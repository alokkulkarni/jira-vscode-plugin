import axios, { AxiosInstance } from 'axios';
import { TokenSet } from './types';

export class JiraClient {
  private baseUrl: string;
  private http: AxiosInstance;
  private tokenSet?: TokenSet;
  private cloudId?: string;

  constructor(baseUrl: string, tokenSet?: TokenSet, timeout: number = 60000) {
    this.tokenSet = tokenSet;
    this.cloudId = tokenSet?.cloud_id;
    
    // When using OAuth (we have cloud_id), must use Atlassian API Gateway
    // Direct site URL only works with Basic Auth, not OAuth Bearer tokens
    if (this.cloudId && tokenSet?.access_token) {
      this.baseUrl = `https://api.atlassian.com/ex/jira/${this.cloudId}`;
      console.log('Using Atlassian API Gateway for OAuth:', this.baseUrl);
    } else {
      this.baseUrl = baseUrl.replace(/\/$/, '');
      console.log('Using configured Jira URL:', this.baseUrl);
    }
    
    this.http = axios.create({ baseURL: this.baseUrl, timeout });
    if (tokenSet?.access_token) this.http.defaults.headers.common['Authorization'] = `Bearer ${tokenSet.access_token}`;
  }

  // Get boards optionally filtered by projectKey
  public async getBoards(projectKey?: string) {
    // Use agile API endpoint for boards
    const params: any = {};
    if (projectKey) params.projectKeyOrId = projectKey;
    return this.request('/rest/agile/1.0/board', params);
  }

  // Get available transitions for an issue
  public async getTransitions(issueKey: string): Promise<Array<{ id: string; name: string }>> {
    const data = await this.request(`/rest/api/3/issue/${issueKey}/transitions`);
    return (data.transitions || []).map((t: any) => ({ id: t.id, name: t.name }));
  }

  // handle 401 by invoking a provided refresh callback (optional)
  public set401Handler(handler: () => Promise<TokenSet | undefined>) {
    // wrap request to detect 401
    const originalGet = this.http.get.bind(this.http);
    this.http.get = async (path: string, opts?: any) => {
      try {
        return await originalGet(path, opts);
      } catch (err: any) {
        if (err.response && err.response.status === 401 && handler) {
          console.log('Caught 401 in GET, attempting refresh...');
          try {
            const newTokens = await handler();
            if (newTokens?.access_token) {
              console.log('Refresh successful, retrying GET...');
              this.setTokenSet(newTokens);
              // Update headers for this specific retry request as well
              if (opts) {
                 opts.headers = { ...opts.headers, Authorization: `Bearer ${newTokens.access_token}` };
              } else {
                 opts = { headers: { Authorization: `Bearer ${newTokens.access_token}` } };
              }
              return await originalGet(path, opts);
            } else {
              console.log('Refresh returned no tokens');
            }
          } catch (refreshErr) {
            console.error('Error during refresh/retry:', refreshErr);
          }
        }
        throw err;
      }
    };

    const originalPost = this.http.post.bind(this.http);
    this.http.post = async (path: string, data?: any, opts?: any) => {
      try {
        return await originalPost(path, data, opts);
      } catch (err: any) {
        if (err.response && err.response.status === 401 && handler) {
          console.log('Caught 401 in POST, attempting refresh...');
          try {
            const newTokens = await handler();
            if (newTokens?.access_token) {
              console.log('Refresh successful, retrying POST...');
              this.setTokenSet(newTokens);
              if (opts) {
                 opts.headers = { ...opts.headers, Authorization: `Bearer ${newTokens.access_token}` };
              } else {
                 opts = { headers: { Authorization: `Bearer ${newTokens.access_token}` } };
              }
              return await originalPost(path, data, opts);
            } else {
              console.log('Refresh returned no tokens');
            }
          } catch (refreshErr) {
            console.error('Error during refresh/retry:', refreshErr);
          }
        }
        throw err;
      }
    };
  }

  // convenience wrapper to search backlog or upcoming issues by project/assignee
  public async searchBacklogForUser(accountId: string, projectKey?: string, nextPageToken?: string, maxResults = 50) {
    // Filter for future sprints and To Do status as requested
    const jqlParts = [
        `assignee = "${accountId}"`, 
        'statusCategory = "To Do"',
        'sprint in futureSprints()'
    ];
    if (projectKey) jqlParts.unshift(`project = "${projectKey}"`);
    const jql = jqlParts.join(' AND ') + ' ORDER BY rank ASC';
    return this.searchIssues(jql, nextPageToken, maxResults);
  }

  public setTokenSet(tokenSet: TokenSet) {
    console.log('JiraClient.setTokenSet called with token:', !!tokenSet.access_token, 'cloud_id:', tokenSet.cloud_id);
    this.tokenSet = tokenSet;
    this.cloudId = tokenSet.cloud_id;
    
    // Update base URL to use API Gateway when we have OAuth credentials
    if (this.cloudId && tokenSet.access_token) {
      this.baseUrl = `https://api.atlassian.com/ex/jira/${this.cloudId}`;
      this.http.defaults.baseURL = this.baseUrl;
      console.log('Updated baseURL to API Gateway:', this.baseUrl);
    }
    
    this.http.defaults.headers.common['Authorization'] = `Bearer ${tokenSet.access_token}`;
    console.log('Authorization header updated');
  }

  private async request(path: string, params?: any) {
    const fullUrl = `${this.baseUrl}${path}`;
    console.log('Making request to:', fullUrl, 'with params:', params);
    const res = await this.http.get(path, { params });
    console.log('Request successful, got response');
    return res.data;
  }

  // Get current user
  public async getMyself() {
    return this.request('/rest/api/3/myself');
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  // Get full issue details including rendered fields (HTML description), changelog and field names
  public async getIssue(issueKey: string) {
    return this.request(`/rest/api/3/issue/${issueKey}`, { expand: 'renderedFields,changelog,names' });
  }

  // JQL search with pagination. Excludes closed/resolved by default unless explicitly requested.
  // Uses /rest/api/3/search/jql (cursor-based)
  public async searchIssues(jql: string, nextPageToken?: string, maxResults = 50, fields?: string[], expand?: string): Promise<{ issues: any[]; nextPageToken?: string; names?: any }> {
    const body: any = {
      jql,
      maxResults,
      fields: fields || ['summary', 'status', 'statusCategory', 'description', 'issuetype', 'priority', 'assignee', 'project', 'updated', 'created', 'customfield_*'],
      expand: expand || 'names'
    };
    if (nextPageToken) {
      body.nextPageToken = nextPageToken;
    }

    console.log('Making request to search/jql with body:', body);
    const res = await this.http.post('/rest/api/3/search/jql', body);
    console.log('Request successful, got response');
    const data = res.data;
    return { issues: data.issues || [], nextPageToken: data.nextPageToken, names: data.names };
  }

  // Helper to iterate through all pages
  public async *searchAllPaginated(jql: string, pageSize = 50, fields?: string[], expand?: string) {
    let nextPageToken: string | undefined = undefined;
    do {
      const result: { issues: any[], nextPageToken?: string } = await this.searchIssues(jql, nextPageToken, pageSize, fields, expand);
      const issues = result.issues;
      for (const i of issues) yield i;
      nextPageToken = result.nextPageToken;
    } while (nextPageToken);
  }

  // Get active sprints for a board (boardId) — using agile API
  public async getSprintsForBoard(boardId: number) {
    return this.request(`/rest/agile/1.0/board/${boardId}/sprint`, { state: 'active' });
  }

  // Get issues for a sprint
  public async getIssuesForSprint(sprintId: number, startAt = 0, maxResults = 50) {
    const data = await this.request(`/rest/agile/1.0/sprint/${sprintId}/issue`, { startAt, maxResults });
    return { issues: data.issues || [], total: data.total || 0 };
  }

  // Add a comment to an issue
  public async addComment(issueKey: string, text: string) {
    const body = {
      version: 1,
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: text
            }
          ]
        }
      ]
    };
    return this.http.post(`/rest/api/3/issue/${issueKey}/comment`, { body }).then((r: any) => r.data);
  }

  // Transition an issue giving transition id
  public async transitionIssue(issueKey: string, transitionId: string | number) {
    return this.http.post(`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: String(transitionId) } }).then((r: any) => r.data);
  }

  // Quick health calculation: percent completed (based on status category), remaining estimate sum if available
  public static sprintHealthFromIssues(issues: any[]) {
    const totals = { done: 0, inprogress: 0, todo: 0 };
    for (const issue of issues) {
      const cat = (issue.fields?.status?.statusCategory?.key || '').toLowerCase();
      if (cat.includes('done')) totals.done++;
      else if (cat.includes('indeterminate') || cat.includes('in progress') || cat.includes('inprogress')) totals.inprogress++;
      else totals.todo++;
    }
    const total = totals.done + totals.inprogress + totals.todo;
    const percentDone = total === 0 ? 0 : Math.round((totals.done / total) * 100);
    return { totals, total, percentDone };
  }
}
