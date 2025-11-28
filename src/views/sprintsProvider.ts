import * as vscode from 'vscode';
import * as path from 'path';
import { JiraClient } from '../jiraClient';

export class SprintsProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChangeTreeData: vscode.EventEmitter<vscode.TreeItem | undefined | null> = new vscode.EventEmitter<vscode.TreeItem | undefined | null>();
  readonly onDidChangeTreeData: vscode.Event<vscode.TreeItem | undefined | null> = this._onDidChangeTreeData.event;

  constructor(private client: JiraClient, private extensionPath: string) {}

  refresh(): void { 
    console.log('SprintsProvider.refresh() called');
    this._onDidChangeTreeData.fire(undefined); 
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem | Thenable<vscode.TreeItem> { return element; }

  async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
    try {
      // Verify authentication first, similar to IssuesProvider
      // This ensures we fail fast if the token is invalid
      await this.client.getMyself();

      // If element is a Project Group (under a sprint)
      if (element && (element as any).projectIssues) {
        return (element as any).projectIssues.map((issue: any) => this.createIssueItem(issue));
      }

      // If element is a sprint node, show its children (health + projects)
      if (element && (element as any).sprintId) {
        return this.getChildrenForSprint((element as any).sprintId);
      }

      // If element is a Board node, show its sprints
      if (element && (element as any).boardId) {
          return this.getSprintsForBoard((element as any).boardId);
      }

      // Root level: show active sprints
      const cfg = vscode.workspace.getConfiguration('jira');
      let boardId = cfg.get<number>('boardId');
      
      if (!boardId) {
        // Try to auto-detect
        const projectKey = cfg.get<string>('projectKey');
        
        try {
            const boardsData: any = await this.client.getBoards(projectKey);
            const boards = boardsData.values || [];

            if (boards.length > 0) {
                // If multiple boards, try to find the most relevant one (e.g. Scrum)
                // or just pick the first one to avoid showing a list and failing to load sprints automatically
                const scrumBoard = boards.find((b: any) => b.type === 'scrum');
                if (scrumBoard) {
                    boardId = scrumBoard.id;
                    console.log(`Auto-detected Scrum board: ${scrumBoard.name} (ID: ${boardId})`);
                } else {
                    boardId = boards[0].id;
                    console.log(`Auto-detected board: ${boards[0].name} (ID: ${boardId})`);
                }
            } else {
                 const item = new vscode.TreeItem('No boards found');
                 item.description = 'Configure `jira.projectKey` or `jira.boardId`';
                 return [item];
            }
        } catch (err) {
            console.error('Error auto-detecting board:', err);
            throw err; // Re-throw to trigger fallback
        }
      }

      if (boardId) {
        console.log(`Fetching sprints for board ID: ${boardId}`);
        return this.getSprintsForBoard(boardId);
      }
      
      return [];
    } catch (err: any) {
      console.error('Error loading sprints:', err);
      
      // Fallback: If 401 (Scope mismatch) or 403, try JQL fallback
      if (err.response && (err.response.status === 401 || err.response.status === 403)) {
          console.log('Board API failed with auth error, attempting JQL fallback...');
          return this.getSprintsFromJQL();
      }

      if (err.response) {
          console.error('Error Response Data:', JSON.stringify(err.response.data, null, 2));
          console.error('Error Response Headers:', JSON.stringify(err.response.headers, null, 2));
      }
      const is401 = err.response?.status === 401;
      const msg = is401 ? '⚠️ Not signed in' : '⚠️ Error loading sprints';
      const errorItem = new vscode.TreeItem(msg);
      
      if (is401) {
        errorItem.tooltip = 'Click to sign in to Jira';
        errorItem.command = { command: 'jira.signIn', title: 'Sign In' };
      } else {
        errorItem.description = err.message || 'Unknown error';
        errorItem.tooltip = JSON.stringify(err.response?.data || err.message);
      }
      return [errorItem];
    }
  }

  // Fallback: Fetch active sprints by searching for issues in open sprints
  private async getSprintsFromJQL(): Promise<vscode.TreeItem[]> {
      try {
          const cfg = vscode.workspace.getConfiguration('jira');
          const projectKey = cfg.get<string>('projectKey');
          
          // JQL to find issues in open sprints
          // Note: 'openSprints()' finds sprints that are active.
          let jql = 'sprint in openSprints()';
          if (projectKey) {
              jql += ` AND project = "${projectKey}"`;
          }
          jql += ' ORDER BY rank ASC';

          console.log('Fallback JQL:', jql);
          
          // We need to fetch custom fields to find the Sprint field
          // We ask for 'names' expansion to identify the field ID
          // Request '*all' to ensure we get the sprint field and other custom fields
          const { issues, names } = await this.client.searchIssues(jql, undefined, 100, ['*all'], 'names');
          
          if (!issues || issues.length === 0) {
              return [new vscode.TreeItem('No active sprints found (JQL)')];
          }

          // Find the Sprint field ID
          // It usually looks like "com.pyxis.greenhopper.jira:gh-sprint"
          let sprintFieldId = Object.keys(names || {}).find(key => 
              names[key].toLowerCase().includes('sprint')
          );

          // Fallback: Inspect the first issue to find a field that looks like a sprint
          if (!sprintFieldId && issues.length > 0) {
             console.log('Searching issue fields for Sprint structure...');
             const firstIssue = issues[0];
             for (const key of Object.keys(firstIssue.fields)) {
                 const val = firstIssue.fields[key];
                 // Sprint field is an array of objects, and usually has 'id', 'state', 'name'
                 if (Array.isArray(val) && val.length > 0 && val[0].id && val[0].state && val[0].name) {
                     // Double check if it looks like a sprint
                     if (val[0].startDate || val[0].endDate || val[0].completeDate || val[0].state === 'active' || val[0].state === 'future' || val[0].state === 'closed') {
                         sprintFieldId = key;
                         console.log(`Found potential Sprint field by structure: ${key}`);
                         break;
                     }
                 }
             }
          }

          if (!sprintFieldId) {
              console.warn('Could not identify Sprint field in JQL response');
              return [new vscode.TreeItem('⚠️ Could not identify Sprint field')];
          }

          console.log('Identified Sprint field ID:', sprintFieldId);

          // Extract unique sprints
          const sprintsMap = new Map<number, any>();
          
          for (const issue of issues) {
              const sprints = issue.fields[sprintFieldId];
              if (Array.isArray(sprints)) {
                  for (const s of sprints) {
                      if (s.state === 'active' && !sprintsMap.has(s.id)) {
                          sprintsMap.set(s.id, s);
                      }
                  }
              }
          }

          const items: vscode.TreeItem[] = [];
          for (const sprint of sprintsMap.values()) {
              const ti = new vscode.TreeItem(sprint.name);
              ti.description = `State: ${sprint.state} (via JQL)`;
              ti.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
              (ti as any).sprintId = sprint.id;
              items.push(ti);
          }

          return items.length ? items : [new vscode.TreeItem('No active sprints found')];

      } catch (err: any) {
          console.error('JQL Fallback failed:', err);
          const errorItem = new vscode.TreeItem('⚠️ Failed to load sprints');
          errorItem.description = 'Missing permissions for Board API and JQL fallback failed';
          return [errorItem];
      }
  }

  private async getSprintsForBoard(boardId: number): Promise<vscode.TreeItem[]> {
      try {
        const sprintsData: any = await this.client.getSprintsForBoard(boardId);
        const items: vscode.TreeItem[] = [];

        for (const sprint of sprintsData.values || []) {
            const ti = new vscode.TreeItem(sprint.name);
            ti.description = `State: ${sprint.state} — start: ${sprint.startDate || 'n/a'}`;
            ti.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
            // attach sprint id for expansion
            (ti as any).sprintId = sprint.id;
            items.push(ti);
        }
        return items.length ? items : [new vscode.TreeItem('No active sprints')];
      } catch (err: any) {
          console.error(`Failed to get sprints for board ${boardId}:`, err);
          throw err;
      }
  }

  // When a sprint node is expanded, show health & projects
  async getChildrenForSprint(sprintId: number): Promise<vscode.TreeItem[]> {
    const items: vscode.TreeItem[] = [];
    const allIssues: any[] = [];
    
    try {
        let startAt = 0;
        const pageSize = 50;
        while (true) {
            const { issues, total } = await this.client.getIssuesForSprint(sprintId, startAt, pageSize);
            allIssues.push(...issues);
            startAt += issues.length;
            if (startAt >= total || issues.length === 0) break;
        }
    } catch (err: any) {
        console.error(`Failed to get issues for sprint ${sprintId} via Agile API:`, err);
        
        // Fallback to JQL if Agile API fails (e.g. 401/403 scopes)
        if (err.response && (err.response.status === 401 || err.response.status === 403)) {
            console.log(`Attempting JQL fallback for sprint ${sprintId}...`);
            try {
                const jql = `sprint = ${sprintId}`;
                // Use searchAllPaginated to get all issues
                for await (const issue of this.client.searchAllPaginated(jql)) {
                    allIssues.push(issue);
                }
            } catch (jqlErr) {
                console.error('JQL fallback for sprint issues failed:', jqlErr);
                return [new vscode.TreeItem('⚠️ Failed to load sprint issues')];
            }
        } else {
             const errorItem = new vscode.TreeItem('⚠️ Error loading sprint issues');
             errorItem.tooltip = err.message;
             return [errorItem];
        }
    }

    const health = (this.client.constructor as any).sprintHealthFromIssues(allIssues);
    const healthItem = new vscode.TreeItem(`Health: ${health.percentDone}% done (${health.totals.done}/${health.total})`);
    healthItem.description = 'Click for details';
    healthItem.iconPath = new vscode.ThemeIcon('pulse');
    healthItem.command = {
        command: 'jira.openSprintHealth',
        title: 'Open Sprint Health',
        arguments: [sprintId]
    };
    items.push(healthItem);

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
    for (const projName of Object.keys(groups).sort()) {
      const count = groups[projName].length;
      const item = new vscode.TreeItem(projName, vscode.TreeItemCollapsibleState.Collapsed);
      item.contextValue = 'jiraProject';
      item.iconPath = new vscode.ThemeIcon('project');
      item.description = `(${count})`;
      item.id = `sprint-${sprintId}-project-${projName}`;
      (item as any).projectIssues = groups[projName];
      items.push(item);
    }

    return items;
  }

  private createIssueItem(issue: any): vscode.TreeItem {
    const ti = new vscode.TreeItem(`${issue.key}: ${issue.fields?.summary || ''}`);
    ti.id = issue.key;
    ti.tooltip = issue.fields?.description || '';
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
