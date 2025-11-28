import * as vscode from 'vscode';
import { JiraAuth } from './auth';
import { JiraClient } from './jiraClient';
import { IssuesProvider } from './views/issuesProvider';
import { SprintsProvider } from './views/sprintsProvider';
import { IssuePanel } from './views/issuePanel';
import { SprintHealthPanel } from './views/sprintHealthPanel';

export async function activate(context: vscode.ExtensionContext) {
  console.log('=== JIRA EXTENSION ACTIVATING ===');
  console.log('Extension context:', !!context);
  const auth = new JiraAuth(context);
  console.log('JiraAuth instance created');
  
  // Initialize client secret from SecretStorage
  await auth.initializeClientSecret();
  console.log('Client secret initialized');

  // Try to get stored token and initialize client early
  let saved = await auth.getStoredToken();
  const baseUrl = vscode.workspace.getConfiguration('jira').get('baseUrl', 'https://your-domain.atlassian.net');
  
  // Check if stored token has site_url (new format) - if not, need to re-authenticate
  if (saved && !saved.site_url) {
    console.log('Stored token missing site_url, clearing old token - user needs to re-authenticate');
    await auth.signOut();
    saved = undefined;
  }
  
  const client = new JiraClient(baseUrl, saved);
  // wire auth refresh into client
  client.set401Handler(async () => {
    // Force refresh because we got a 401
    const refreshed = await auth.refreshTokenIfNeeded(true);
    if (refreshed) client.setTokenSet(refreshed);
    return refreshed;
  });

  const issuesProvider = new IssuesProvider(client, context.extensionPath);
  const sprintsProvider = new SprintsProvider(client, context.extensionPath);
  const backlogProvider = new (require('./views/backlogProvider').BacklogProvider)(client, context.extensionPath);

  vscode.window.registerTreeDataProvider('jiraIssuesView', issuesProvider);
  vscode.window.registerTreeDataProvider('jiraSprintsView', sprintsProvider);
  vscode.window.registerTreeDataProvider('jiraBacklogView', backlogProvider);

  console.log('Registering jira.signIn command...');
  const signInDisposable = vscode.commands.registerCommand('jira.signIn', async () => {
    console.log('=== JIRA SIGN IN COMMAND TRIGGERED ===');
    try {
      console.log('Calling auth.signIn()...');
      const token = await auth.signIn();
      console.log('Sign in successful, got token');
      // Update client with new token
      client.setTokenSet(token);
      // Refresh all tree views
      issuesProvider.refresh();
      sprintsProvider.refresh();
      backlogProvider.refresh();
      // Show the Jira view in the activity bar
      await vscode.commands.executeCommand('workbench.view.extension.jira');
      vscode.window.showInformationMessage('Jira signed in');
    } catch (err) {
      console.error('Sign in error:', err);
      vscode.window.showErrorMessage('Jira sign-in failed: ' + String(err));
    }
  });
  console.log('jira.signIn command registered, disposable:', !!signInDisposable);
  context.subscriptions.push(signInDisposable);

  context.subscriptions.push(vscode.commands.registerCommand('jira.signOut', async () => {
    await auth.signOut();
    vscode.window.showInformationMessage('Jira signed out');
  }));

  context.subscriptions.push(vscode.commands.registerCommand('jira.refresh', async () => {
    console.log('Refreshing all Jira tree views...');
    issuesProvider.refresh();
    sprintsProvider.refresh();
    backlogProvider.refresh();
    vscode.window.showInformationMessage('Jira views refreshed');
  }));

  context.subscriptions.push(vscode.commands.registerCommand('jira.openIssueInBrowser', async (issue: any) => {
    try {
      // Handle both full issue object and simplified object { key: ... }
      const key = issue.key || (issue.issue && issue.issue.key); 
      if (!key) {
          throw new Error('Issue key missing');
      }
      
      IssuePanel.createOrShow(context.extensionUri, client, key);
    } catch (err) {
      vscode.window.showErrorMessage('Failed to open issue: ' + String(err));
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('jira.openSprintHealth', async (sprintId: number) => {
    try {
      if (!sprintId) {
          throw new Error('Sprint ID missing');
      }
      SprintHealthPanel.createOrShow(context.extensionUri, client, sprintId);
    } catch (err) {
      vscode.window.showErrorMessage('Failed to open sprint health: ' + String(err));
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('jira.configureBoard', async () => {
    const current = vscode.workspace.getConfiguration('jira').get('boardId');
    const input = await vscode.window.showInputBox({ prompt: 'Enter Board Id', value: current ? String(current) : '' });
    if (input) {
      await vscode.workspace.getConfiguration('jira').update('boardId', Number(input), vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage('Saved boardId');
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('jira.commentIssue', async (issue: any) => {
    try {
      const comment = await vscode.window.showInputBox({ prompt: `Comment for ${issue.key}` });
      if (!comment) return;
      await client.addComment(issue.key, comment);
      vscode.window.showInformationMessage('Comment added.');
      issuesProvider.refresh();
    } catch (err) {
      vscode.window.showErrorMessage('Failed to add comment: ' + String(err));
    }
  }));

    context.subscriptions.push(vscode.commands.registerCommand('jira.transitionIssue', async (issue: any) => {
    try {
      // Handle TreeItem or direct object
      const key = issue.key || issue.id || (issue.issue && issue.issue.key);
      if (!key) {
          vscode.window.showErrorMessage('Could not determine issue key');
          return;
      }

      // Fetch available transitions dynamically
      const transitions = await client.getTransitions(key);
      if (!transitions || transitions.length === 0) {
        vscode.window.showWarningMessage(`No transitions available for ${key}`);
        return;
      }
      
      const items = transitions.map(t => ({ label: t.name, id: t.id }));
      const selected = await vscode.window.showQuickPick(items, { 
        placeHolder: `Select transition for ${key}` 
      });
      
      if (!selected) return;
      
      await client.transitionIssue(key, selected.id);
      vscode.window.showInformationMessage(`Issue ${key} transitioned to ${selected.label}.`);
      
      // Refresh views to show new status
      issuesProvider.refresh();
      sprintsProvider.refresh();
      backlogProvider.refresh();
    } catch (err) {
        vscode.window.showErrorMessage('Failed to transition issue: ' + String(err));
    }
  }));

  // Client and tree views already initialized above
}

export function deactivate() {}
