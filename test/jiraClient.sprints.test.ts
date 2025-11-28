const { expect } = require('chai');
const sinon = require('sinon');
const axios = require('axios');
const { JiraClient } = require('../dist/jiraClient');

describe('JiraClient sprints and boards', () => {
  let createStub;
  beforeEach(() => {
    createStub = sinon.stub(axios, 'create');
  });
  afterEach(() => sinon.restore());

  it('getSprintsForBoard calls agile endpoint', async () => {
    const fakeGet = sinon.stub().resolves({ data: { values: [{ id: 1, name: 'S1', state: 'active' }] } });
    createStub.returns({ get: fakeGet });
    const client = new JiraClient('https://example.atlassian.net');
    const res = await client.getSprintsForBoard(10);
    expect(res.values).to.be.an('array').with.length(1);
  });

  it('getIssuesForSprint returns issues', async () => {
    const fakeGet = sinon.stub().resolves({ data: { issues: [{ id: '1' }], total: 1 } });
    createStub.returns({ get: fakeGet });
    const client = new JiraClient('https://example.atlassian.net');
    const res = await client.getIssuesForSprint(5);
    expect(res.issues).to.have.length(1);
  });
});
