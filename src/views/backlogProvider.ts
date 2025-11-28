import * as vscode from 'vscode';
import * as path from 'path';
import { JiraClient } from '../jiraClient';

export class BacklogProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChangeTreeData: vscode.EventEmitter<vscode.TreeItem | undefined | null> = new vscode.EventEmitter<vscode.TreeItem | undefined | null>();
  readonly onDidChangeTreeData: vscode.Event<vscode.TreeItem | undefined | null> = this._onDidChangeTreeData.event;

  constructor(private client: JiraClient, private extensionPath: string) {}

  refresh(): void { 
    console.log('BacklogProvider.refresh() called');
    this._onDidChangeTreeData.fire(undefined); 
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem | Thenable<vscode.TreeItem> { return element; }

  async getChildren(): Promise<vscode.TreeItem[]> {
    try {
      const user = (await this.client.getMyself()) as any;
      const accountId = user.accountId || user.key || user.name;
      // optional projectKey configured
      const projectKey = vscode.workspace.getConfiguration('jira').get('projectKey') as string | undefined;

      const { issues } = await this.client.searchBacklogForUser(accountId, projectKey, undefined, 50);
      
      const items: vscode.TreeItem[] = [];

      if (!issues || issues.length === 0) {
          items.push(new vscode.TreeItem('No upcoming tickets'));
          return items;
      }

      const issueItems = issues.map((issue: any) => {
        const ti = new vscode.TreeItem(`${issue.key}: ${issue.fields?.summary || ''}`);
        ti.id = issue.key;
        ti.command = { 
            command: 'jira.openIssueInBrowser', 
            title: 'Open Issue', 
            arguments: [{ key: issue.key, summary: issue.fields?.summary }] 
        };
        ti.contextValue = 'jiraIssue';
        ti.iconPath = this.getIconForIssue(issue);
        return ti;
      });
      
      return items.concat(issueItems);
    } catch (err: any) {
      console.error('Error loading backlog:', err);
      const errorMsg = err.response?.status === 401 ? '⚠️ Not signed in' : '⚠️ Failed to load backlog';
      const errorItem = new vscode.TreeItem(errorMsg);
      errorItem.tooltip = 'Click to sign in to Jira';
      errorItem.command = { command: 'jira.signIn', title: 'Sign In' };
      return [errorItem];
    }
  }

  private getIconForIssue(issue: any): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } | undefined {
    const statusCat = (issue.fields?.status?.statusCategory?.key || issue.fields?.statusCategory?.key || '').toLowerCase();
    
    if (statusCat.includes('done')) {
      return new vscode.ThemeIcon('check', new vscode.ThemeColor('testing.iconPassed'));
    } else if (statusCat.includes('indeterminate') || statusCat.includes('inprogress')) {
      return new vscode.ThemeIcon('sync', new vscode.ThemeColor('charts.blue'));
    } else {
      return new vscode.ThemeIcon('circle-outline', new vscode.ThemeColor('disabledForeground'));
    }
  }
}
