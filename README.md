# Jira VSCode Plugin

A production-ready VS Code extension that integrates with Jira Cloud using OAuth 2.0 with PKCE support. View your assigned issues, active sprints with health metrics, and upcoming backlog items directly in VS Code.

## Features

✅ **OAuth 2.0 Authentication with PKCE** - Secure browser-based authentication with automatic token refresh  
✅ **My Issues View** - See all issues assigned to you, filtered by status  
✅ **Sprint Management** - View active sprints with health metrics (% complete, todo/in progress/done counts)  
✅ **Backlog View** - Track upcoming tickets from your backlog  
✅ **Issue Actions** - Add comments, transition issues with dynamic state picker  
✅ **Status Icons** - Visual indicators for todo/in-progress/done states  
✅ **Pagination Support** - Automatic handling of large result sets  
✅ **Error Handling** - Exponential backoff retry logic and actionable error messages  

## Quick Start

### For End Users

1. **Install the extension** from VS Code Marketplace (or VSIX file)
2. **Configure your Jira instance**:
   - Open Settings: **Cmd+,** (Mac) or **Ctrl+,** (Windows/Linux)
   - Search for **"Jira: Base Url"**
   - Set it to your company's Jira URL (e.g., `https://your-company.atlassian.net`)
3. **Sign in**:
   - Open Command Palette: **Cmd+Shift+P** (Mac) or **Ctrl+Shift+P** (Windows/Linux)
   - Run: **Jira: Sign In**
   - Authorize in the browser that opens
4. **View your work**: Check the Jira sidebar for Issues, Sprints, and Backlog views

### For Extension Developers (One-time Setup)

Before publishing, register an OAuth app at [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/):
1. Create an **OAuth 2.0 integration**
2. Add callback URL: `http://localhost:53825/callback`
3. Enable permissions: `read:jira-user`, `read:jira-work`, `write:jira-work`, `offline_access`
4. Copy the **Client ID** and update line 12 in `src/auth.ts`
5. Rebuild and package the extension

## Commands

| Command | Description |
|---------|-------------|
| `Jira: Sign In` | Open browser for OAuth authentication |
| `Jira: Sign Out` | Clear stored credentials |
| `Jira: Refresh` | Refresh all tree views |
| `Jira: Configure Board` | Set board ID for sprint view |
| `Jira: Open Issue in Browser` | Open selected issue in Jira (context menu) |
| `Jira: Comment Issue` | Add comment to issue (context menu) |
| `Jira: Transition Issue` | Change issue status with dynamic picker (context menu) |

## Configuration

The extension only requires one setting:

- **`jira.baseUrl`** (required) - Your Jira Cloud instance URL (e.g., `https://your-company.atlassian.net`)

All OAuth credentials are embedded in the extension. Users don't need to register OAuth apps or configure client IDs.

## Production Deployment

### 1. Update Package Metadata

Edit `package.json`:
- Set real `publisher` name (must match your VS Code Marketplace publisher)
- Update `repository.url` to your GitHub/GitLab repo
- Add `homepage` URL if you have docs site

### 2. Set Up Publishing Workflow

Create a [Personal Access Token](https://dev.azure.com/) for VS Code Marketplace:
- Organization: All accessible organizations
- Scopes: Marketplace (Manage)

Add secret `VSCE_PAT` to your GitHub repository (Settings → Secrets and variables → Actions)

The included `.github/workflows/publish.yml` will publish on:
- New releases (via GitHub Releases)
- Manual workflow dispatch with version bump

### 3. Security & Dependencies

✅ **Supply Chain Security**:
- `package-lock.json` committed (203 dependencies, 0 vulnerabilities)
- Dependabot enabled (`.github/dependabot.yml`) for daily updates
- CI runs `npm audit` on every push/PR

✅ **OAuth Security**:
- PKCE support prevents authorization code interception
- Tokens stored in VS Code SecretStorage (encrypted)
- Automatic token refresh with 60s buffer before expiry
- Exponential backoff retry for transient network errors

### 4. Testing

```bash
npm install
npm run build
npm test  # Runs 11 unit + integration tests
```

Test coverage includes:
- OAuth token exchange and refresh
- Jira API pagination
- Sprint health calculation
- Error handling (401, 404, timeouts)
- Issue transitions and comments
- Mock server with nock for E2E-like tests

### 5. Publishing

**Manual publish**:
```bash
npm ci
npm run build
npx vsce package  # Creates .vsix file
npx vsce publish -p <YOUR_PAT>
```

**Automated via GitHub Actions**:
- Push a Git tag: `git tag v0.1.0 && git push --tags`
- Create GitHub Release from tag
- Workflow publishes to Marketplace automatically

## Architecture

### OAuth Flow (PKCE)
1. Generate `code_verifier` (64 random bytes, base64url)
2. Compute `code_challenge` = SHA256(code_verifier) as base64url
3. Redirect to `https://auth.atlassian.com/authorize` with challenge
4. Local express server on `localhost:53825` captures auth code
5. Exchange code for tokens at `https://auth.atlassian.com/oauth/token` with verifier
6. Store tokens in VS Code SecretStorage
7. Refresh proactively 60s before expiry

### API Client
- Axios with 15s timeout
- Automatic pagination via generator functions
- 401 handler invokes token refresh and retries request
- Exponential backoff (3 attempts, 1s/2s/3s delays)

### Tree Views
- `IssuesProvider`: JQL query for user's non-done issues
- `SprintsProvider`: Active sprints with expandable health metrics
- `BacklogProvider`: Upcoming issues filtered by project

## Development

```bash
git clone https://github.com/your-org/jira-vscode-plugin.git
cd jira-vscode-plugin
npm install
npm run build
npm test
```

### Testing Locally

**Option 1: Debug Mode (Recommended for development)**
- Press F5 in VS Code to launch Extension Development Host

**Option 2: Install VSIX Package**
1. Build the VSIX: `npx vsce package`
2. In VS Code, open Command Palette (Cmd+Shift+P / Ctrl+Shift+P)
3. Run: `Extensions: Install from VSIX...`
4. Select `jira-vscode-plugin.vsix` file
5. Restart VS Code when prompted

**Option 3: Install via Terminal**
```bash
code --install-extension jira-vscode-plugin.vsix
```

To uninstall:
```bash
code --uninstall-extension your-publisher.jira-vscode-plugin
```

## Troubleshooting

**"Token refresh failed"**: Check OAuth app scopes include `offline_access`. Run `Jira: Sign Out` and sign in again.

**"No active sprints"**: Configure board ID with `Jira: Configure Board` command.

**Icons not showing**: Ensure `resources/icons/` folder exists and is included in VSIX package.

**Port 53825 in use**: Change `jira.redirectPort` setting to another port (must match OAuth app redirect URI).

## Contributing

1. Fork the repository
2. Create feature branch: `git checkout -b feature/my-feature`
3. Run tests: `npm test`
4. Commit changes: `git commit -am 'Add feature'`
5. Push: `git push origin feature/my-feature`
6. Open Pull Request

## License

MIT - See LICENSE file for details

