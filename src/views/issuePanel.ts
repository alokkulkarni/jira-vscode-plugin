import * as vscode from 'vscode';
import { JiraClient } from '../jiraClient';

export class IssuePanel {
  public static currentPanel: IssuePanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, private client: JiraClient, private issueKey: string) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    
    // Handle messages from the webview
    this._panel.webview.onDidReceiveMessage(
      async message => {
        switch (message.command) {
          case 'addComment':
            await this.handleAddComment(message.text);
            return;
        }
      },
      null,
      this._disposables
    );

    this._update();
  }

  private async handleAddComment(text: string) {
      if (!text) return;
      try {
          await this.client.addComment(this.issueKey, text);
          vscode.window.showInformationMessage('Comment added');
          this._update(); // Refresh to show new comment
      } catch (e) {
          vscode.window.showErrorMessage('Failed to add comment: ' + String(e));
      }
  }

  public static createOrShow(extensionUri: vscode.Uri, client: JiraClient, issueKey: string) {
    const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

    // If we already have a panel, show it.
    if (IssuePanel.currentPanel) {
      IssuePanel.currentPanel._panel.reveal(column);
      IssuePanel.currentPanel.updateIssue(issueKey);
      return;
    }

    // Otherwise, create a new panel.
    const panel = vscode.window.createWebviewPanel(
      'jiraIssue',
      `Issue: ${issueKey}`,
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'resources')]
      }
    );

    IssuePanel.currentPanel = new IssuePanel(panel, extensionUri, client, issueKey);
  }

  public updateIssue(issueKey: string) {
      this.issueKey = issueKey;
      this._update();
  }

  private async _update() {
    const webview = this._panel.webview;
    this._panel.title = `${this.issueKey}`;
    webview.html = this._getLoadingHtml();
    
    try {
        const issue = await this.client.getIssue(this.issueKey);
        webview.html = this._getIssueHtml(issue);
    } catch (e) {
        webview.html = this._getErrorHtml(String(e));
    }
  }

  private _getLoadingHtml() {
      return `<!DOCTYPE html>
      <html>
        <head>
            <style>
                body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 20px; }
            </style>
        </head>
        <body>
            <h2>Loading ${this.issueKey}...</h2>
        </body>
      </html>`;
  }
  
  private _getErrorHtml(error: string) {
      return `<!DOCTYPE html>
      <html>
        <head>
            <style>
                body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 20px; }
                .error { color: var(--vscode-errorForeground); }
            </style>
        </head>
        <body>
            <h2>Error loading ${this.issueKey}</h2>
            <p class="error">${error}</p>
        </body>
      </html>`;
  }

  private _getIssueHtml(issue: any) {
      const fields = issue.fields || {};
      const rendered = issue.renderedFields || {};

      const summary = fields.summary;
      const description = rendered.description || fields.description || 'No description provided.';
      const status = fields.status?.name || 'Unknown';
      const statusCategoryKey = fields.status?.statusCategory?.key || '';
      
      let statusBadgeStyle = '';
      if (statusCategoryKey === 'done') {
          statusBadgeStyle = 'background-color: var(--vscode-testing-iconPassed); color: var(--vscode-editor-background);';
      } else if (statusCategoryKey === 'indeterminate' || statusCategoryKey === 'inprogress') {
          statusBadgeStyle = 'background-color: var(--vscode-charts-blue); color: var(--vscode-editor-background);';
      } else {
          statusBadgeStyle = 'background-color: var(--vscode-descriptionForeground); color: var(--vscode-editor-background);';
      }
      
      // Details
      const assignee = fields.assignee ? fields.assignee.displayName : 'Unassigned';
      const assigneeAvatar = fields.assignee?.avatarUrls?.['24x24'] || '';
      
      const reporter = fields.reporter ? fields.reporter.displayName : 'Unknown';
      const reporterAvatar = fields.reporter?.avatarUrls?.['24x24'] || '';

      const labels = fields.labels && fields.labels.length > 0 ? fields.labels.join(', ') : 'None';
      
      const parent = fields.parent ? `${fields.parent.key} ${fields.parent.fields?.summary || ''}` : 'None';
      
      const fixVersions = fields.fixVersions && fields.fixVersions.length > 0 
          ? fields.fixVersions.map((v: any) => v.name).join(', ') 
          : 'None';
          
      const priority = fields.priority ? fields.priority.name : 'None';
      const priorityIcon = fields.priority?.iconUrl || '';

      // Custom Fields Processing
      const names = issue.names || {};
      const getFieldValueByName = (name: string) => {
          const key = Object.keys(names).find(k => names[k].toLowerCase() === name.toLowerCase());
          return key ? issue.fields[key] : undefined;
      };

      // Team
      const teamObj = getFieldValueByName('Team');
      const teamName = teamObj ? (teamObj.title || teamObj.name || 'Unknown Team') : 'None';
      // Team avatar is tricky, sometimes in avatarUrl, sometimes not available easily. 
      // We'll use a generic icon or just text if not found.

      // Sprint
      const sprintRaw = getFieldValueByName('Sprint');
      let sprintDisplay = 'None';
      if (Array.isArray(sprintRaw) && sprintRaw.length > 0) {
          // Usually we want the active sprint or the last one
          // Sprints in API are often objects { name: "Sprint 1", state: "active", ... }
          // Or sometimes strings depending on API version/config. 
          // In v3 it's usually objects.
          const activeSprint = sprintRaw.find((s: any) => s.state === 'active');
          const lastSprint = sprintRaw[sprintRaw.length - 1];
          const targetSprint = activeSprint || lastSprint;
          
          sprintDisplay = targetSprint.name;
          if (sprintRaw.length > 1) {
              sprintDisplay += ` <span class="badge">+${sprintRaw.length - 1}</span>`;
          }
      }

      // Story Points
      const storyPoints = getFieldValueByName('Story point estimate') || getFieldValueByName('Story Points');
      const storyPointsDisplay = (storyPoints !== undefined && storyPoints !== null) ? storyPoints : 'Not Estimated';

      const created = new Date(fields.created).toLocaleString();
      const updated = new Date(fields.updated).toLocaleString();
      const issueLink = `${this.client.getBaseUrl().replace(/\/$/, '')}/browse/${issue.key}`;

      // --- Activity Stream Processing ---
      
      interface ActivityItem {
          type: 'comment' | 'history';
          author: string;
          avatar: string;
          created: Date;
          html: string;
          id: string;
      }

      const activities: ActivityItem[] = [];

      // 1. Process Comments
      const commentsRaw = (rendered.comment && rendered.comment.comments) 
          ? rendered.comment.comments 
          : (fields.comment && fields.comment.comments ? fields.comment.comments : []);
      
      for (const c of commentsRaw) {
          activities.push({
              type: 'comment',
              id: c.id,
              author: c.author.displayName,
              avatar: c.author.avatarUrls?.['24x24'] || '',
              created: new Date(c.created),
              html: `
                <div class="activity-item comment">
                    <div class="activity-header">
                        <img src="${c.author.avatarUrls?.['24x24'] || ''}" class="avatar-small" />
                        <span class="activity-author">${c.author.displayName}</span>
                        <span class="activity-action">added a comment</span>
                        <span class="activity-date">${new Date(c.created).toLocaleString()}</span>
                    </div>
                    <div class="activity-body">${c.body}</div>
                </div>`
          });
      }

      // 2. Process History (Changelog)
      if (issue.changelog && issue.changelog.histories) {
          for (const h of issue.changelog.histories) {
              const author = h.author.displayName;
              const avatar = h.author.avatarUrls?.['24x24'] || '';
              const created = new Date(h.created);
              
              // Group items by type or just list them
              const changes = h.items.map((item: any) => {
                  const field = item.field;
                  const from = item.fromString || item.from || '(empty)';
                  const to = item.toString || item.to || '(empty)';
                  return `<div class="history-change">
                            <span class="field-name">${field}</span>: 
                            <span class="old-value">${from}</span> 
                            &rarr; 
                            <span class="new-value">${to}</span>
                          </div>`;
              }).join('');

              activities.push({
                  type: 'history',
                  id: h.id,
                  author: author,
                  avatar: avatar,
                  created: created,
                  html: `
                    <div class="activity-item history">
                        <div class="activity-header">
                            <img src="${avatar}" class="avatar-small" />
                            <span class="activity-author">${author}</span>
                            <span class="activity-action">updated the issue</span>
                            <span class="activity-date">${created.toLocaleString()}</span>
                        </div>
                        <div class="activity-body">${changes}</div>
                    </div>`
              });
          }
      }

      // Sort by date descending
      activities.sort((a, b) => b.created.getTime() - a.created.getTime());

      const allActivityHtml = activities.map(a => a.html).join('');
      const commentsOnlyHtml = activities.filter(a => a.type === 'comment').map(a => a.html).join('');
      const historyOnlyHtml = activities.filter(a => a.type === 'history').map(a => a.html).join('');

      return `<!DOCTYPE html>
      <html lang="en">
      <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${issue.key}</title>
          <style>
              body { 
                  font-family: var(--vscode-font-family); 
                  color: var(--vscode-editor-foreground); 
                  background-color: var(--vscode-editor-background); 
                  padding: 0 20px 40px 20px;
                  line-height: 1.5;
              }
              a { color: var(--vscode-textLink-foreground); text-decoration: none; }
              a:hover { text-decoration: underline; }
              
              h1 { font-size: 1.8em; margin-bottom: 0.5em; border-bottom: 1px solid var(--vscode-widget-border); padding-bottom: 10px; }
              h2 { font-size: 1.2em; margin-top: 1.5em; margin-bottom: 0.5em; border-bottom: 1px solid var(--vscode-settings-headerBorder); padding-bottom: 4px; }
              
              .details-grid {
                  display: grid;
                  grid-template-columns: 150px 1fr;
                  gap: 10px 20px;
                  margin-bottom: 20px;
                  background: var(--vscode-editor-inactiveSelectionBackground);
                  padding: 15px;
                  border-radius: 4px;
              }
              .label { font-weight: 600; opacity: 0.8; }
              .value { display: flex; align-items: center; gap: 8px; }
              
              .avatar-small { width: 20px; height: 20px; border-radius: 50%; vertical-align: middle; }
              .status-badge { 
                  padding: 2px 8px; 
                  border-radius: 3px; 
                  background-color: var(--vscode-badge-background); 
                  color: var(--vscode-badge-foreground);
                  font-size: 0.9em;
              }
              .badge {
                  padding: 2px 6px;
                  border-radius: 3px;
                  background-color: var(--vscode-badge-background);
                  color: var(--vscode-badge-foreground);
                  font-size: 0.85em;
                  opacity: 0.9;
              }
              
              .description { margin-top: 10px; padding: 10px; border: 1px solid var(--vscode-widget-border); border-radius: 4px; }
              .description img { max-width: 100%; }
              
              /* Activity Section */
              .activity-section { margin-top: 30px; }
              .tabs { display: flex; gap: 10px; border-bottom: 1px solid var(--vscode-widget-border); margin-bottom: 15px; }
              .tab { 
                  padding: 8px 16px; 
                  cursor: pointer; 
                  border-bottom: 2px solid transparent; 
                  opacity: 0.7;
              }
              .tab:hover { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }
              .tab.active { 
                  border-bottom-color: var(--vscode-panelTitle-activeBorder); 
                  opacity: 1; 
                  font-weight: 600;
              }
              
              .activity-list { display: none; }
              .activity-list.active { display: block; }

              .activity-item { margin-bottom: 20px; border-bottom: 1px solid var(--vscode-widget-border); padding-bottom: 10px; }
              .activity-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 0.9em; flex-wrap: wrap; }
              .activity-author { font-weight: 600; }
              .activity-action { opacity: 0.8; }
              .activity-date { opacity: 0.6; margin-left: auto; font-size: 0.85em; }
              .activity-body { padding-left: 28px; }
              
              .history-change { margin-bottom: 4px; font-family: var(--vscode-editor-font-family); font-size: 0.9em; }
              .field-name { font-weight: 600; color: var(--vscode-textPreformat-foreground); }
              .old-value { text-decoration: line-through; opacity: 0.7; }
              .new-value { font-weight: 600; }

              .add-comment { margin-top: 20px; display: flex; flex-direction: column; gap: 10px; background: var(--vscode-editor-inactiveSelectionBackground); padding: 15px; border-radius: 4px; }
              textarea { 
                  background: var(--vscode-input-background); 
                  color: var(--vscode-input-foreground); 
                  border: 1px solid var(--vscode-input-border);
                  padding: 8px;
                  min-height: 80px;
                  font-family: inherit;
                  resize: vertical;
              }
              button {
                  background-color: var(--vscode-button-background);
                  color: var(--vscode-button-foreground);
                  border: none;
                  padding: 8px 16px;
                  cursor: pointer;
                  align-self: flex-start;
                  border-radius: 2px;
              }
              button:hover { background-color: var(--vscode-button-hoverBackground); }

              .actions { margin-top: 20px; padding-top: 10px; border-top: 1px solid var(--vscode-widget-border); }
              .btn-link { 
                  background-color: var(--vscode-button-secondaryBackground); 
                  color: var(--vscode-button-secondaryForeground); 
                  padding: 6px 12px; 
                  border-radius: 2px; 
                  display: inline-block; 
                  font-size: 0.9em;
              }
          </style>
      </head>
      <body>
          <h1>${issue.key}: ${summary}</h1>
          
          <div class="details-grid">
              <div class="label">Status</div>
              <div class="value"><span class="status-badge" style="${statusBadgeStyle}">${status}</span></div>

              <div class="label">Assignee</div>
              <div class="value">
                  ${assigneeAvatar ? `<img src="${assigneeAvatar}" class="avatar-small" />` : ''}
                  ${assignee}
              </div>

              <div class="label">Reporter</div>
              <div class="value">
                  ${reporterAvatar ? `<img src="${reporterAvatar}" class="avatar-small" />` : ''}
                  ${reporter}
              </div>

              <div class="label">Priority</div>
              <div class="value">
                  ${priorityIcon ? `<img src="${priorityIcon}" class="avatar-small" />` : ''}
                  ${priority}
              </div>

              <div class="label">Labels</div>
              <div class="value">${labels}</div>

              <div class="label">Parent</div>
              <div class="value">${parent}</div>

              <div class="label">Team</div>
              <div class="value">${teamName}</div>

              <div class="label">Sprint</div>
              <div class="value">${sprintDisplay}</div>

              <div class="label">Story Points</div>
              <div class="value"><span class="badge">${storyPointsDisplay}</span></div>

              <div class="label">Fix Versions</div>
              <div class="value">${fixVersions}</div>

              <div class="label">Created</div>
              <div class="value">${created}</div>
              
              <div class="label">Updated</div>
              <div class="value">${updated}</div>
          </div>

          <h2>Description</h2>
          <div class="description">
              ${description}
          </div>

          <div class="activity-section">
              <h2>Activity</h2>
              <div class="tabs">
                  <div class="tab active" data-target="all">All</div>
                  <div class="tab" data-target="comments">Comments</div>
                  <div class="tab" data-target="history">History</div>
              </div>

              <div id="activity-all" class="activity-list active">
                  ${allActivityHtml || '<p>No activity yet.</p>'}
              </div>
              <div id="activity-comments" class="activity-list">
                  ${commentsOnlyHtml || '<p>No comments yet.</p>'}
              </div>
              <div id="activity-history" class="activity-list">
                  ${historyOnlyHtml || '<p>No history available.</p>'}
              </div>
              
              <div class="add-comment">
                  <h3>Add Comment</h3>
                  <textarea id="comment-text" placeholder="Write a comment..."></textarea>
                  <button id="submit-comment">Post Comment</button>
              </div>
          </div>

          <div class="actions">
              <a href="${issueLink}" class="btn-link">Open in Jira Browser</a>
          </div>

          <script>
              const vscode = acquireVsCodeApi();
              
              // Tab switching logic
              document.querySelectorAll('.tab').forEach(tab => {
                  tab.addEventListener('click', () => {
                      // Remove active class from all tabs and lists
                      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
                      document.querySelectorAll('.activity-list').forEach(l => l.classList.remove('active'));
                      
                      // Add active class to clicked tab
                      tab.classList.add('active');
                      
                      // Show corresponding list
                      const target = tab.getAttribute('data-target');
                      document.getElementById('activity-' + target).classList.add('active');
                  });
              });

              document.getElementById('submit-comment').addEventListener('click', () => {
                  const text = document.getElementById('comment-text').value;
                  if (text) {
                      vscode.postMessage({ command: 'addComment', text: text });
                      document.getElementById('comment-text').value = '';
                  }
              });
          </script>
      </body>
      </html>`;
  }

  public dispose() {
    IssuePanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) {
        x.dispose();
      }
    }
  }
}
