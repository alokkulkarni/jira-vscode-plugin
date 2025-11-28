const { expect } = require('chai');
const sinon = require('sinon');
const axios = require('axios');
const { JiraClient } = require('../dist/jiraClient');

describe('JiraClient actions', () => {
  let createStub;
  beforeEach(() => {
    createStub = sinon.stub(axios, 'create');
  });
  afterEach(() => sinon.restore());

  it('addComment posts to comment endpoint', async () => {
    const fakePost = sinon.stub().resolves({ data: { id: '100' } });
    createStub.returns({ post: fakePost });
    const client = new JiraClient('https://example.atlassian.net');
    const res = await client.addComment('PRJ-1', 'hello');
    expect(res.id).to.equal('100');
    sinon.assert.calledWith(fakePost, '/rest/api/3/issue/PRJ-1/comment', { body: 'hello' });
  });

  it('transitionIssue posts transition', async () => {
    const fakePost = sinon.stub().resolves({ data: {} });
    createStub.returns({ post: fakePost });
    const client = new JiraClient('https://example.atlassian.net');
    await client.transitionIssue('PRJ-1', 5);
    sinon.assert.calledWith(fakePost, '/rest/api/3/issue/PRJ-1/transitions', { transition: { id: '5' } });
  });
});
