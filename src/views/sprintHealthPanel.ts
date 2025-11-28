import * as vscode from 'vscode';
import { JiraClient } from '../jiraClient';

export class SprintHealthPanel {
  public static currentPanel: SprintHealthPanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];
  private _client: JiraClient;
  private _sprintId: number;

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, client: JiraClient, sprintId: number) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._client = client;
    this._sprintId = sprintId;

    this._update();

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
  }

  public static createOrShow(extensionUri: vscode.Uri, client: JiraClient, sprintId: number) {
    const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

    if (SprintHealthPanel.currentPanel) {
      SprintHealthPanel.currentPanel._panel.reveal(column);
      SprintHealthPanel.currentPanel._sprintId = sprintId;
      SprintHealthPanel.currentPanel._update();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'jiraSprintHealth',
      `Sprint ${sprintId} Health`,
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'resources')]
      }
    );

    SprintHealthPanel.currentPanel = new SprintHealthPanel(panel, extensionUri, client, sprintId);
  }

  public dispose() {
    SprintHealthPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) x.dispose();
    }
  }

  private async _update() {
    this._panel.webview.html = this._getLoadingHtml();
    
    try {
      // Fetch all issues for the sprint
      const allIssues: any[] = [];
      let startAt = 0;
      const pageSize = 50;
      
      // We need to find the Story Points field. 
      // We'll fetch the first page with 'names' to identify it.
      let storyPointFieldId: string | undefined;
      
      try {
          // Try Agile API first
          const firstPage = await this._client.getIssuesForSprint(this._sprintId, 0, pageSize);
          allIssues.push(...firstPage.issues);
          const total = firstPage.total;
          
          while (allIssues.length < total) {
              startAt += pageSize;
              const next = await this._client.getIssuesForSprint(this._sprintId, startAt, pageSize);
              allIssues.push(...next.issues);
              if (next.issues.length === 0) break;
          }
      } catch (err: any) {
          console.error(`Failed to get issues for sprint ${this._sprintId} via Agile API:`, err);
          
          // Fallback to JQL if Agile API fails (e.g. 401/403 scopes)
          if (err.response && (err.response.status === 401 || err.response.status === 403)) {
              console.log(`Attempting JQL fallback for sprint ${this._sprintId}...`);
              const jql = `sprint = ${this._sprintId}`;
              // Use searchAllPaginated to get all issues
              for await (const issue of this._client.searchAllPaginated(jql)) {
                  allIssues.push(issue);
              }
          } else {
              throw err;
          }
      }

      // Calculate metrics
      const health = (this._client.constructor as any).sprintHealthFromIssues(allIssues);
      
      // Resources (Assignees)
      const resources: Record<string, { name: string, avatar: string, issues: number, points: number, status: any }> = {};
      
      // Try to find Story Points field by looking at keys in fields that might be it?
      // Without 'names', it's hard. 
      // Let's assume we can't easily get Story Points without 'names'.
      // We can try to fetch one issue with expand=names to find the field ID.
      if (allIssues.length > 0) {
          try {
             const sample = await this._client.getIssue(allIssues[0].key);
             const names = sample.names;
             storyPointFieldId = Object.keys(names).find(key => names[key] === 'Story Points');
          } catch (e) {
              console.log('Failed to fetch issue names for Story Points detection', e);
          }
      }

      let totalPoints = 0;
      let completedPoints = 0;

      for (const issue of allIssues) {
        const assignee = issue.fields.assignee;
        const key = assignee ? assignee.accountId : 'unassigned';
        const name = assignee ? assignee.displayName : 'Unassigned';
        const avatar = assignee ? assignee.avatarUrls['48x48'] : '';
        
        if (!resources[key]) {
            resources[key] = { name, avatar, issues: 0, points: 0, status: { done: 0, inprogress: 0, todo: 0 } };
        }
        
        resources[key].issues++;
        
        const points = storyPointFieldId ? (issue.fields[storyPointFieldId] || 0) : 0;
        resources[key].points += points;
        totalPoints += points;

        const statusCat = (issue.fields.status?.statusCategory?.key || '').toLowerCase();
        if (statusCat.includes('done')) {
            resources[key].status.done++;
            completedPoints += points;
        } else if (statusCat.includes('indeterminate') || statusCat.includes('inprogress')) {
            resources[key].status.inprogress++;
        } else {
            resources[key].status.todo++;
        }
      }

      // Velocity (Current Sprint)
      const velocity = {
          total: totalPoints,
          completed: completedPoints,
          percent: totalPoints > 0 ? Math.round((completedPoints / totalPoints) * 100) : 0
      };

      this._panel.webview.html = this._getHtmlForWebview(health, resources, velocity, this._sprintId);
    } catch (err: any) {
      this._panel.webview.html = `<html><body><h3>Error loading sprint health</h3><p>${err.message}</p></body></html>`;
    }
  }

  private _getLoadingHtml() {
    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Sprint Health</title>
        <style>
            body { font-family: var(--vscode-font-family); padding: 20px; color: var(--vscode-editor-foreground); }
        </style>
    </head>
    <body>
        <h2>Loading Sprint Health...</h2>
    </body>
    </html>`;
  }

  private _getHtmlForWebview(health: any, resources: any, velocity: any, sprintId: number) {
    const resourceRows = Object.values(resources).map((r: any) => `
        <tr>
            <td style="display: flex; align-items: center; gap: 10px;">
                ${r.avatar ? `<img src="${r.avatar}" width="24" height="24" style="border-radius: 50%;">` : ''}
                ${r.name}
            </td>
            <td>${r.issues}</td>
            <td>${r.points}</td>
            <td>
                <div style="display: flex; height: 6px; width: 100px; background: #eee; border-radius: 3px; overflow: hidden;">
                    <div style="width: ${(r.status.done / r.issues) * 100}%; background: var(--vscode-testing-iconPassed);"></div>
                    <div style="width: ${(r.status.inprogress / r.issues) * 100}%; background: var(--vscode-charts-blue);"></div>
                </div>
            </td>
        </tr>
    `).join('');

    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Sprint ${sprintId} Health</title>
        <style>
            body { font-family: var(--vscode-font-family); padding: 20px; color: var(--vscode-editor-foreground); background-color: var(--vscode-editor-background); }
            h2, h3 { color: var(--vscode-editor-foreground); }
            .card { background: var(--vscode-editor-widget-background); padding: 15px; border-radius: 6px; margin-bottom: 20px; border: 1px solid var(--vscode-widget-border); }
            .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; }
            .metric { font-size: 24px; font-weight: bold; }
            .label { font-size: 12px; opacity: 0.8; }
            table { width: 100%; border-collapse: collapse; }
            th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--vscode-widget-border); }
            th { opacity: 0.7; font-weight: normal; }
            .progress-bar { height: 10px; background: var(--vscode-widget-shadow); border-radius: 5px; overflow: hidden; display: flex; margin-top: 10px; }
            .bar-done { background: var(--vscode-testing-iconPassed); }
            .bar-progress { background: var(--vscode-charts-blue); }
            .bar-todo { background: var(--vscode-disabledForeground); }
        </style>
    </head>
    <body>
        <h2>Sprint ${sprintId} Overview</h2>
        
        <div class="grid">
            <div class="card">
                <div class="label">Completion</div>
                <div class="metric">${health.percentDone}%</div>
                <div class="progress-bar">
                    <div class="bar-done" style="width: ${(health.totals.done / health.total) * 100}%"></div>
                    <div class="bar-progress" style="width: ${(health.totals.inprogress / health.total) * 100}%"></div>
                    <div class="bar-todo" style="width: ${(health.totals.todo / health.total) * 100}%"></div>
                </div>
                <div style="margin-top: 5px; font-size: 12px; display: flex; gap: 10px;">
                    <span style="color: var(--vscode-testing-iconPassed)">● Done: ${health.totals.done}</span>
                    <span style="color: var(--vscode-charts-blue)">● In Progress: ${health.totals.inprogress}</span>
                    <span style="opacity: 0.5">● To Do: ${health.totals.todo}</span>
                </div>
            </div>

            <div class="card">
                <div class="label">Velocity (Story Points)</div>
                <div class="metric">${velocity.completed} / ${velocity.total}</div>
                <div class="label">${velocity.percent}% Completed</div>
            </div>

            <div class="card">
                <div class="label">Total Issues</div>
                <div class="metric">${health.total}</div>
            </div>
        </div>

        <h3>Resource Allocation</h3>
        <div class="card">
            <table>
                <thead>
                    <tr>
                        <th>Assignee</th>
                        <th>Issues</th>
                        <th>Points</th>
                        <th>Progress</th>
                    </tr>
                </thead>
                <tbody>
                    ${resourceRows}
                </tbody>
            </table>
        </div>
    </body>
    </html>`;
  }
}
