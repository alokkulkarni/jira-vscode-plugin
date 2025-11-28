import * as vscode from 'vscode';
import * as path from 'path';
import { JiraClient } from '../jiraClient';

export class IssuesProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChangeTreeData: vscode.EventEmitter<vscode.TreeItem | undefined | null> = new vscode.EventEmitter<vscode.TreeItem | undefined | null>();
  readonly onDidChangeTreeData: vscode.Event<vscode.TreeItem | undefined | null> = this._onDidChangeTreeData.event;

  constructor(private client: JiraClient, private extensionPath: string) {}

  refresh(): void {
    console.log('IssuesProvider.refresh() called');
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem | Thenable<vscode.TreeItem> {
    return element;
  }

  async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
    // If expanding a project group, return its issues
    if (element && (element as any).projectIssues) {
      return (element as any).projectIssues.map((issue: any) => this.createIssueItem(issue));
    }

    // If expanding an issue (no children currently supported), return empty
    if (element) {
      return [];
    }

    // Root: fetch all issues and group by project
    try {
      console.log('Calling client.getMyself()...');
      const user = (await this.client.getMyself()) as any;
      const accountId = user.accountId || user.key || user.name;
      const jql = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';
      console.log('Searching with JQL:', jql);

      const allIssues: any[] = [];
      for await (const issue of this.client.searchAllPaginated(jql, 50)) {
        allIssues.push(issue);
      }
      console.log('Found', allIssues.length, 'issues');

      // Group by project
      const groups: Record<string, any[]> = {};
      for (const issue of allIssues) {
        const projName = issue.fields?.project?.name || 'Unknown Project';
        if (!groups[projName]) {
          groups[projName] = [];
        }
        groups[projName].push(issue);
      }

      // Create project folders
      return Object.keys(groups).sort().map(projName => {
        const count = groups[projName].length;
        const item = new vscode.TreeItem(projName, vscode.TreeItemCollapsibleState.Collapsed);
        item.contextValue = 'jiraProject';
        item.iconPath = new vscode.ThemeIcon('project');
        item.description = `(${count})`;
        item.id = `project-${projName}`;
        (item as any).projectIssues = groups[projName];
        return item;
      });

    } catch (err: any) {
      console.error('Error loading issues:', err);
      const errorMsg = err.response?.status === 401 ? '⚠️ Not signed in' : '⚠️ Failed to load issues';
      const errorItem = new vscode.TreeItem(errorMsg);
      errorItem.tooltip = 'Click to sign in to Jira';
      errorItem.command = { command: 'jira.signIn', title: 'Sign In' };
      return [errorItem];
    }
  }

  private createIssueItem(issue: any): vscode.TreeItem {
    const ti = new vscode.TreeItem(`${issue.key}: ${issue.fields?.summary || '<No Summary>'}`);
    ti.id = issue.key; // Set stable ID
    (ti as any).key = issue.key; // Attach key for commands
    ti.tooltip = issue.fields?.description || '';
    ti.collapsibleState = vscode.TreeItemCollapsibleState.None;
    
    ti.command = { 
        command: 'jira.openIssueInBrowser', 
        title: 'Open Issue', 
        arguments: [{ key: issue.key, summary: issue.fields?.summary }] 
    };
    ti.contextValue = 'jiraIssue';
    ti.iconPath = this.getIconForIssue(issue);
    return ti;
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
