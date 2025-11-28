const { expect } = require('chai');
const sinon = require('sinon');
const axios = require('axios');
const { JiraClient } = require('../dist/jiraClient');

describe('JiraClient', () => {
  let httpGetStub: any;
  let httpPostStub: any;

  beforeEach(() => {
    // stub axios.create to return an object with a .get and .post method
    httpGetStub = sinon.stub();
    httpPostStub = sinon.stub();
    sinon.stub(axios, 'create').returns({ 
      get: httpGetStub, 
      post: httpPostStub,
      defaults: { headers: { common: {} } }
    });
  });
  afterEach(() => {
    sinon.restore();
  });

  it('searchIssues should return issues and nextPageToken', async () => {
    const sample = { issues: [{ id: '1' }], nextPageToken: 'token' };
    httpPostStub.resolves({ data: sample });
    const client = new JiraClient('https://example.atlassian.net');
    const res = await client.searchIssues('jql', undefined, 50);
    expect(res.issues).to.be.an('array').with.length(1);
    expect(res.nextPageToken).to.equal('token');
  });

  it('searchAllPaginated should iterate through pages', async () => {
    httpPostStub.onFirstCall().resolves({ data: { issues: [{ id: 'a' }], nextPageToken: 'token1' } });
    httpPostStub.onSecondCall().resolves({ data: { issues: [{ id: 'b' }], nextPageToken: undefined } });
    const client = new JiraClient('https://example.atlassian.net');
    const arr: any[] = [];
    for await (const i of client.searchAllPaginated('jql', 1)) {
      arr.push(i);
    }
    expect(arr).to.have.length(2);
  });

  it('sprintHealthFromIssues calculates percentDone', () => {
    const issues = [
      { fields: { status: { statusCategory: { key: 'done' } } } },
      { fields: { status: { statusCategory: { key: 'indeterminate' } } } },
    ];
    const h = JiraClient.sprintHealthFromIssues(issues);
    expect(h.percentDone).to.equal(50);
  });
});
