"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const chai_1 = require("chai");
const sinon_1 = __importDefault(require("sinon"));
const auth_1 = require("../src/auth");
// Note: JiraAuth uses vscode.ExtensionContext; here we test token storage helpers by faking context
describe('JiraAuth', () => {
    it('stores and retrieves token via secret storage', async () => {
        const fakeSecrets = {
            store: sinon_1.default.stub().resolves(),
            get: sinon_1.default.stub().resolves(JSON.stringify({ access_token: 'x' })),
            delete: sinon_1.default.stub().resolves()
        };
        const fakeContext = { secrets: fakeSecrets };
        const auth = new auth_1.JiraAuth(fakeContext);
        const token = await auth.getStoredToken();
        (0, chai_1.expect)(token?.access_token).to.equal('x');
    });
});
//# sourceMappingURL=auth.test.js.map