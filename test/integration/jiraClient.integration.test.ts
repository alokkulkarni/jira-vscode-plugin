const { expect } = require('chai');
const nock = require('nock');
const { JiraClient } = require('../../dist/jiraClient');

describe('JiraClient Integration Tests', () => {
  const baseUrl = 'https://test.atlassian.net';
  const accessToken = 'test_token_12345';

  beforeEach(() => {
    nock.cleanAll();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  describe('Authentication and API Calls', () => {
    it('should make authenticated API call with bearer token', async () => {
      const mockUser = { accountId: 'user123', displayName: 'Test User', emailAddress: 'test@example.com' };
      
      nock(baseUrl, {
        reqheaders: {
          'authorization': `Bearer ${accessToken}`
        }
      })
        .get('/rest/api/3/myself')
        .reply(200, mockUser);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const result = await client.getMyself();
      
      expect(result).to.deep.equal(mockUser);
    });

    it('should handle pagination correctly across multiple pages', async () => {
      const jql = 'assignee = currentUser()';
      
      // Page 1
      nock(baseUrl)
        .post('/rest/api/3/search/jql', { jql, maxResults: 2, fields: ['*all'] })
        .reply(200, {
          nextPageToken: 'token1',
          issues: [
            { key: 'TEST-1', fields: { summary: 'Issue 1' } },
            { key: 'TEST-2', fields: { summary: 'Issue 2' } }
          ]
        });

      // Page 2
      nock(baseUrl)
        .post('/rest/api/3/search/jql', { jql, maxResults: 2, fields: ['*all'], nextPageToken: 'token1' })
        .reply(200, {
          nextPageToken: 'token2',
          issues: [
            { key: 'TEST-3', fields: { summary: 'Issue 3' } },
            { key: 'TEST-4', fields: { summary: 'Issue 4' } }
          ]
        });

      // Page 3
      nock(baseUrl)
        .post('/rest/api/3/search/jql', { jql, maxResults: 2, fields: ['*all'], nextPageToken: 'token2' })
        .reply(200, {
          issues: [
            { key: 'TEST-5', fields: { summary: 'Issue 5' } }
          ]
        });

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const allIssues = [];
      
      for await (const issue of client.searchAllPaginated(jql, 2)) {
        allIssues.push(issue);
      }
      
      expect(allIssues).to.have.lengthOf(5);
      expect(allIssues[0].key).to.equal('TEST-1');
      expect(allIssues[4].key).to.equal('TEST-5');
    });
  });

  describe('Sprint and Board Operations', () => {
    it('should fetch active sprints for a board', async () => {
      const boardId = 1;
      const mockSprints = {
        values: [
          { id: 10, name: 'Sprint 10', state: 'active', startDate: '2024-01-01' },
          { id: 11, name: 'Sprint 11', state: 'active', startDate: '2024-01-15' }
        ]
      };

      nock(baseUrl)
        .get(`/rest/agile/1.0/board/${boardId}/sprint`)
        .query({ state: 'active' })
        .reply(200, mockSprints);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const result = await client.getSprintsForBoard(boardId);
      
      expect(result.values).to.have.lengthOf(2);
      expect(result.values[0].name).to.equal('Sprint 10');
    });

    it('should fetch issues for a sprint', async () => {
      const sprintId = 10;
      const mockIssues = {
        total: 3,
        startAt: 0,
        maxResults: 50,
        issues: [
          { key: 'SPRINT-1', fields: { summary: 'Task 1', status: { statusCategory: { key: 'done' } } } },
          { key: 'SPRINT-2', fields: { summary: 'Task 2', status: { statusCategory: { key: 'indeterminate' } } } },
          { key: 'SPRINT-3', fields: { summary: 'Task 3', status: { statusCategory: { key: 'new' } } } }
        ]
      };

      nock(baseUrl)
        .get(`/rest/agile/1.0/sprint/${sprintId}/issue`)
        .query({ startAt: 0, maxResults: 50 })
        .reply(200, mockIssues);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const result = await client.getIssuesForSprint(sprintId);
      
      expect(result.issues).to.have.lengthOf(3);
      expect(result.total).to.equal(3);
    });
  });

  describe('Issue Actions', () => {
    it('should get available transitions for an issue', async () => {
      const issueKey = 'TEST-123';
      const mockTransitions = {
        transitions: [
          { id: '11', name: 'To Do' },
          { id: '21', name: 'In Progress' },
          { id: '31', name: 'Done' }
        ]
      };

      nock(baseUrl)
        .get(`/rest/api/3/issue/${issueKey}/transitions`)
        .reply(200, mockTransitions);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const result = await client.getTransitions(issueKey);
      
      expect(result).to.have.lengthOf(3);
      expect(result[0]).to.deep.equal({ id: '11', name: 'To Do' });
      expect(result[2].name).to.equal('Done');
    });

    it('should add a comment to an issue', async () => {
      const issueKey = 'TEST-456';
      const commentBody = 'This is a test comment';
      const mockResponse = { id: '10001', body: commentBody };

      nock(baseUrl)
        .post(`/rest/api/3/issue/${issueKey}/comment`, { body: commentBody })
        .reply(201, mockResponse);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      const result = await client.addComment(issueKey, commentBody);
      
      expect(result.id).to.equal('10001');
      expect(result.body).to.equal(commentBody);
    });

    it('should transition an issue', async () => {
      const issueKey = 'TEST-789';
      const transitionId = '21';

      nock(baseUrl)
        .post(`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: transitionId } })
        .reply(204);

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      await client.transitionIssue(issueKey, transitionId);
      
      // No error means success (204 No Content)
    });
  });

  describe('Sprint Health Calculation', () => {
    it('should calculate sprint health correctly', () => {
      const issues = [
        { fields: { status: { statusCategory: { key: 'done' } } } },
        { fields: { status: { statusCategory: { key: 'done' } } } },
        { fields: { status: { statusCategory: { key: 'indeterminate' } } } },
        { fields: { status: { statusCategory: { key: 'new' } } } },
        { fields: { status: { statusCategory: { key: 'new' } } } }
      ];

      const health = JiraClient.sprintHealthFromIssues(issues);
      
      expect(health.total).to.equal(5);
      expect(health.totals.done).to.equal(2);
      expect(health.totals.inprogress).to.equal(1);
      expect(health.totals.todo).to.equal(2);
      expect(health.percentDone).to.equal(40); // 2/5 = 40%
    });
  });

  describe('Error Handling', () => {
    it('should handle 404 errors gracefully', async () => {
      nock(baseUrl)
        .get('/rest/api/3/issue/NONEXISTENT-1')
        .reply(404, { errorMessages: ['Issue does not exist'] });

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      
      try {
        await client.request('/rest/api/3/issue/NONEXISTENT-1');
        throw new Error('Should have thrown 404 error');
      } catch (err: any) {
        expect(err.response.status).to.equal(404);
      }
    });

    it('should handle network timeouts', async () => {
      nock(baseUrl)
        .get('/rest/api/3/myself')
        .delayConnection(2000) // Delay beyond 1s timeout
        .reply(200, {});

      const client = new JiraClient(baseUrl, { access_token: accessToken }, 1000);
      
      try {
        await client.getMyself();
        throw new Error('Should have timed out');
      } catch (err: any) {
        expect(err.code).to.match(/ECONNABORTED|timeout/i);
      }
    });
  });

  describe('401 Handling and Token Refresh', () => {
    it('should call 401 handler on unauthorized response', async () => {
      let refreshCalled = false;
      const newToken = { access_token: 'new_token_67890' };

      // First call returns 401
      nock(baseUrl)
        .get('/rest/api/3/myself')
        .reply(401, { message: 'Unauthorized' });

      // After refresh, second call succeeds
      nock(baseUrl)
        .get('/rest/api/3/myself')
        .reply(200, { accountId: 'user123' });

      const client = new JiraClient(baseUrl, { access_token: accessToken });
      
      client.set401Handler(async () => {
        refreshCalled = true;
        return newToken;
      });

      const result = await client.getMyself();
      
      expect(refreshCalled).to.be.true;
      expect(result.accountId).to.equal('user123');
    });
  });
});
