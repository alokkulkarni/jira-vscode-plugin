"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const chai_1 = require("chai");
const sinon_1 = __importDefault(require("sinon"));
const axios_1 = __importDefault(require("axios"));
const jiraClient_1 = require("../src/jiraClient");
describe('JiraClient', () => {
    let httpGetStub;
    beforeEach(() => {
        httpGetStub = sinon_1.default.stub(axios_1.default, 'get');
    });
    afterEach(() => {
        sinon_1.default.restore();
    });
    it('searchIssues should return issues and total', async () => {
        const sample = { issues: [{ id: '1' }], total: 1 };
        httpGetStub.resolves({ data: sample });
        const client = new jiraClient_1.JiraClient('https://example.atlassian.net');
        const res = await client.searchIssues('jql', 0, 50);
        (0, chai_1.expect)(res.issues).to.be.an('array').with.length(1);
        (0, chai_1.expect)(res.total).to.equal(1);
    });
    it('searchAllPaginated should iterate through pages', async () => {
        httpGetStub.onFirstCall().resolves({ data: { issues: [{ id: 'a' }], total: 2 } });
        httpGetStub.onSecondCall().resolves({ data: { issues: [{ id: 'b' }], total: 2 } });
        const client = new jiraClient_1.JiraClient('https://example.atlassian.net');
        const arr = [];
        for await (const i of client.searchAllPaginated('jql', 1)) {
            arr.push(i);
        }
        (0, chai_1.expect)(arr).to.have.length(2);
    });
    it('sprintHealthFromIssues calculates percentDone', () => {
        const issues = [
            { fields: { status: { statusCategory: { key: 'done' } } } },
            { fields: { status: { statusCategory: { key: 'indeterminate' } } } },
        ];
        const h = jiraClient_1.JiraClient.sprintHealthFromIssues(issues);
        (0, chai_1.expect)(h.percentDone).to.equal(50);
    });
});
//# sourceMappingURL=jiraClient.test.js.map