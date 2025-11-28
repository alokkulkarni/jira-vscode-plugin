import * as vscode from 'vscode';
import express from 'express';
import open from 'open';
import axios from 'axios';
import * as crypto from 'crypto';
import { TokenSet } from './types';

export class JiraAuth {
  private context: vscode.ExtensionContext;
  // Embedded OAuth Client ID (public, safe to include in extension)
  // TODO: Replace with your registered OAuth app Client ID from https://developer.atlassian.com/console/myapps/
  private readonly clientId: string = 'J5wNrIhL5wKUKgdA3vzUmknz91vcJqdr';
  // Client secret stored securely in VS Code SecretStorage
  private clientSecret?: string;
  private baseUrl: string;
  private readonly redirectPort: number = 53825;
  // Scopes must match what's enabled in your Atlassian OAuth app
  // Added offline_access to ensure we get a persistent refresh token
  // Added read:jira-software to ensure access to Agile boards/sprints
  private readonly scopes: string = 'read:jira-work read:jira-user manage:jira-project write:jira-work offline_access read:jira-software';

  constructor(context: vscode.ExtensionContext) {
    console.log('=== JiraAuth constructor called ===');
    this.context = context;
    // Only baseUrl needs user configuration (their Jira instance URL)
    this.baseUrl = vscode.workspace.getConfiguration('jira').get('baseUrl', '');
    console.log('Base URL configured:', this.baseUrl || '(empty)');
    console.log('Client ID:', this.clientId);
  }

  /**
   * Initialize client secret from VS Code SecretStorage
   * This must be called after construction and before signing in
   */
  public async initializeClientSecret(): Promise<void> {
    const secretKey = 'jira.clientSecret';
    
    // Try to retrieve existing secret
    this.clientSecret = await this.context.secrets.get(secretKey);
    
    if (!this.clientSecret) {
      // On first run, prompt user for the secret
      const secret = await vscode.window.showInputBox({
          prompt: 'Please enter your Jira OAuth Client Secret',
          password: true,
          ignoreFocusOut: true
      });
      
      if (secret) {
          await this.context.secrets.store(secretKey, secret);
          this.clientSecret = secret;
          console.log('Client secret stored in SecretStorage');
      } else {
          // For development/testing, we might want to throw or handle gracefully
          console.log('No client secret provided');
      }
    } else {
      console.log('Client secret loaded from SecretStorage');
    }
  }

  public async signIn(): Promise<TokenSet> {
    console.log('=== signIn() method called ===');
    
    // Ensure client secret is initialized
    if (!this.clientSecret) {
      await this.initializeClientSecret();
    }
    
    // Validate configuration
    if (!this.clientId || this.clientId === 'YOUR_REGISTERED_CLIENT_ID_HERE') {
      throw new Error('Extension is not configured with a valid OAuth Client ID. Please contact the extension developer.');
    }
    if (!this.baseUrl) {
      throw new Error('jira.baseUrl is not configured. Please set it to your Jira instance URL (e.g., https://your-company.atlassian.net) in VS Code settings.');
    }

    // Minimal 3LO browser-based flow: open authorization URL and run local server to capture code
    const state = Math.random().toString(36).slice(2);
    const redirectUri = `http://localhost:${this.redirectPort}/callback`;

    // PKCE support: generate code_verifier and code_challenge when no client secret is provided
    // NOTE: Atlassian requires client secret for OAuth apps, so PKCE is not used
    let codeVerifier: string | undefined;
    let codeChallenge: string | undefined;
    // Atlassian currently requires client_secret, but we keep PKCE code in case they support it in future
    if (!this.clientSecret) {
      codeVerifier = crypto.randomBytes(64).toString('base64url');
      const sha = crypto.createHash('sha256').update(codeVerifier).digest();
      codeChallenge = Buffer.from(sha).toString('base64url');
      console.log('PKCE Generation:');
      console.log('  code_verifier:', codeVerifier);
      console.log('  code_challenge:', codeChallenge);
    }

    const params = new URLSearchParams({
      audience: 'api.atlassian.com',
      client_id: this.clientId,
      scope: this.scopes,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
      prompt: 'consent'
    });
    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    const authUrl = `https://auth.atlassian.com/authorize?${params.toString()}`;
    
    // Debug: Log the authorization URL (remove in production)
    console.log('=== OAuth Debug Info ===');
    console.log('Full Authorization URL:', authUrl);
    console.log('Client ID:', this.clientId);
    console.log('Redirect URI:', redirectUri);
    console.log('Scopes:', this.scopes);
    console.log('State:', state);
    console.log('PKCE enabled:', !!codeChallenge);
    console.log('code_verifier length:', codeVerifier ? codeVerifier.length : 'N/A');
    console.log('code_challenge:', codeChallenge ? `${codeChallenge.substring(0, 20)}...` : 'N/A');
    console.log('========================');
    
    vscode.window.showInformationMessage(`Opening browser for Jira authentication...`);

    const app = express();
    console.log('Express app created');

    return new Promise<TokenSet>((resolve, reject) => {
      console.log('Inside Promise - setting up callback route');
      app.get('/callback', async (req, res) => {
        console.log('=== Received OAuth callback ===');
        console.log('Query params:', req.query);
        
        const { code, state: returned, error, error_description } = req.query as any;
        
        if (error) {
          const msg = `OAuth error: ${error}${error_description ? ' - ' + error_description : ''}`;
          res.status(400).send(`Authentication failed: ${msg}. You can close this tab.`);
          server.close();
          reject(new Error(msg));
          return;
        }

        if (returned !== state) {
          res.status(400).send('Invalid state parameter. You can close this tab.');
          server.close();
          reject(new Error('Invalid state - possible CSRF attempt'));
          return;
        }

        if (!code) {
          res.status(400).send('Missing authorization code. You can close this tab.');
          server.close();
          reject(new Error('Missing authorization code in callback'));
          return;
        }

        try {
          // Exchange code for token. Use PKCE code_verifier when available.
          console.log('=== Token Exchange Request ===');
          console.log('URL:', 'https://auth.atlassian.com/oauth/token');
          console.log('grant_type:', 'authorization_code');
          console.log('code:', code ? `${code.substring(0, 20)}...` : 'MISSING');
          console.log('redirect_uri:', redirectUri);
          console.log('client_id:', this.clientId);
          console.log('code_verifier (in callback):', codeVerifier ? `${codeVerifier.substring(0, 20)}... (length: ${codeVerifier.length})` : 'MISSING');
          
          // Verify PKCE: hash the code_verifier and compare
          if (codeVerifier) {
            const verifyHash = crypto.createHash('sha256').update(codeVerifier).digest();
            const verifyChallenge = Buffer.from(verifyHash).toString('base64url');
            console.log('Verification - code_challenge from verifier:', verifyChallenge);
          }

          // OAuth 2.0 spec requires application/x-www-form-urlencoded for token requests
          const params = new URLSearchParams();
          params.append('grant_type', 'authorization_code');
          params.append('code', code);
          params.append('redirect_uri', redirectUri);
          params.append('client_id', this.clientId);
          if (this.clientSecret) {
            params.append('client_secret', this.clientSecret);
          }
          if (codeVerifier) {
            params.append('code_verifier', codeVerifier);
          }

          console.log('Full request body:', params.toString());

          const tokenRes = await this.retryWithBackoff(async () => 
            axios.post(`https://auth.atlassian.com/oauth/token`, params.toString(), { 
              headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json'
              } 
            })
          );

          console.log('Token exchange successful!');

          // Fetch accessible Jira sites (cloud IDs)
          const sitesRes = await axios.get('https://api.atlassian.com/oauth/token/accessible-resources', {
            headers: { 'Authorization': `Bearer ${tokenRes.data.access_token}` }
          });
          
          console.log('Accessible sites:', sitesRes.data);
          
          // Use the first site or find the one matching baseUrl
          const sites = sitesRes.data || [];
          let selectedSite = sites.length > 0 ? sites[0] : undefined;
          
          // Try to match configured baseUrl if available
          if (this.baseUrl && sites.length > 1) {
            const matchingSite = sites.find((s: any) => s.url === this.baseUrl);
            if (matchingSite) {
              selectedSite = matchingSite;
              console.log('Matched site for configured baseUrl:', selectedSite.url);
            }
          }
          
          if (!selectedSite) {
            throw new Error('No accessible Jira sites found for this account');
          }

          console.log('Selected Jira site:', selectedSite.url, 'Cloud ID:', selectedSite.id);

          const tokenSet: TokenSet = {
            access_token: tokenRes.data.access_token,
            refresh_token: tokenRes.data.refresh_token,
            expires_at: Date.now() + (tokenRes.data.expires_in || 3600) * 1000,
            cloud_id: selectedSite.id,
            site_url: selectedSite.url
          };

          await this.context.secrets.store('jira.token', JSON.stringify(tokenSet));
          res.send('Authentication successful. You can close this tab.');
          server.close();
          resolve(tokenSet);
        } catch (err: any) {
          console.error('=== Token Exchange Failed ===');
          console.error('Status:', err.response?.status);
          console.error('Status Text:', err.response?.statusText);
          console.error('Error Data:', err.response?.data);
          console.error('Full Error:', err.message);
          const msg = err.response?.data?.error_description || err.response?.data?.error || err.message || 'Unknown error';
          res.status(500).send(`Token exchange failed: ${msg}. You can close this tab.`);
          server.close();
          reject(new Error(`Token exchange failed: ${msg}`));
        }
      });

      console.log('Setting up server to listen on port', this.redirectPort);
      const server = app.listen(this.redirectPort, () => {
        console.log(`OAuth callback server listening on port ${this.redirectPort}`);
        console.log('About to open browser with URL:', authUrl.substring(0, 100) + '...');
        // open browser
        open(authUrl).catch(err => {
          console.error('Failed to open browser:', err);
          vscode.window.showErrorMessage(`Failed to open browser: ${err.message}. Please navigate to: ${authUrl}`);
        });
      });

      server.on('error', (err: any) => {
        console.error('Server error:', err);
        if (err.code === 'EADDRINUSE') {
          reject(new Error(`Port ${this.redirectPort} is already in use. Please close any other applications using this port.`));
        } else {
          reject(new Error(`Failed to start OAuth callback server: ${err.message}`));
        }
      });

      // timeout
      setTimeout(() => {
        try { server.close(); } catch {};
        reject(new Error('Timeout waiting for OAuth callback (3 minutes). Please try again.'));
      }, 3 * 60 * 1000);
    });
  }

  // attempt to refresh token using stored refresh_token
  public async refreshTokenIfNeeded(force = false): Promise<TokenSet | undefined> {
    const current = await this.getStoredToken();
    if (!current || !current.refresh_token) return undefined;
    
    // If not forced and token is still valid (with 1 min buffer), return current
    if (!force && current.expires_at && Date.now() < current.expires_at - 60000) return current; 
    
    try {
      console.log('Refreshing token (force=' + force + ')...');
      const res = await this.retryWithBackoff(async () =>
        axios.post(`https://auth.atlassian.com/oauth/token`, {
          grant_type: 'refresh_token',
          refresh_token: current.refresh_token,
          client_id: this.clientId,
          client_secret: this.clientSecret
        }, { headers: { 'Content-Type': 'application/json' } })
      );
      const tokenSet: TokenSet = {
        access_token: res.data.access_token,
        refresh_token: res.data.refresh_token || current.refresh_token,
        expires_at: Date.now() + (res.data.expires_in || 3600) * 1000,
        cloud_id: current.cloud_id,
        site_url: current.site_url
      };
      await this.context.secrets.store('jira.token', JSON.stringify(tokenSet));
      return tokenSet;
    } catch (err: any) {
      console.error('Token refresh failed:', err.response?.data || err.message);
      vscode.window.showErrorMessage(`Token refresh failed: ${err.message}. Please sign in again.`);
      return undefined;
    }
  }

  public async getStoredToken(): Promise<TokenSet | undefined> {
    const s = await this.context.secrets.get('jira.token');
    if (!s) return undefined;
    try { return JSON.parse(s) as TokenSet; } catch { return undefined; }
  }

  public async signOut() {
    await this.context.secrets.delete('jira.token');
  }

  // Retry helper with exponential backoff (max 3 attempts)
  private async retryWithBackoff<T>(fn: () => Promise<T>, maxAttempts = 3, delayMs = 1000): Promise<T> {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        if (attempt === maxAttempts || err.response?.status === 400 || err.response?.status === 401) {
          throw err; // Don't retry auth errors or after max attempts
        }
        await new Promise(res => setTimeout(res, delayMs * attempt));
      }
    }
    throw new Error('Retry logic failed unexpectedly');
  }
}
