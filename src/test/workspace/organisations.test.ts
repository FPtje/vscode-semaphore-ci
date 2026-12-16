import * as assert from 'assert';

import { ownerOfRemoteUrl, parseOrganisation } from '../../workspace/organisations';

suite('Organisations', () => {
    suite('parseOrganisation', () => {
        test('Accepts a name, a host or a URL', () => {
            assert.strictEqual(parseOrganisation('foo'), 'foo');
            assert.strictEqual(parseOrganisation('  Foo-Bar  '), 'foo-bar');
            assert.strictEqual(parseOrganisation('foo.semaphoreci.com'), 'foo');
            assert.strictEqual(parseOrganisation('https://foo.semaphoreci.com'), 'foo');
            assert.strictEqual(
                parseOrganisation('https://foo.semaphoreci.com/projects/bar?x=1'),
                'foo',
            );
        });

        test('Rejects what is not an organisation', () => {
            assert.strictEqual(parseOrganisation(''), null);
            assert.strictEqual(parseOrganisation('https://me.semaphoreci.com/account'), null);
            assert.strictEqual(parseOrganisation('github.com'), null);
            assert.strictEqual(parseOrganisation('foo bar'), null);
            assert.strictEqual(parseOrganisation('-foo'), null);
        });
    });

    suite('ownerOfRemoteUrl', () => {
        test('Finds the owner in SSH and HTTPS remotes', () => {
            assert.strictEqual(ownerOfRemoteUrl('git@github.com:FPtje/repo.git'), 'fptje');
            assert.strictEqual(ownerOfRemoteUrl('https://github.com/fptje/repo'), 'fptje');
            assert.strictEqual(ownerOfRemoteUrl('https://user@github.com/fptje/repo.git'), 'fptje');
            assert.strictEqual(ownerOfRemoteUrl('ssh://git@github.com:22/fptje/repo'), 'fptje');
            assert.strictEqual(ownerOfRemoteUrl('ssh://git@bitbucket.org/my-org/repo'), 'my-org');
        });

        test('Gives null for remotes without an owner that could be an organisation', () => {
            assert.strictEqual(ownerOfRemoteUrl('/home/user/repo'), null);
            assert.strictEqual(ownerOfRemoteUrl('https://github.com/repo'), null);
            assert.strictEqual(ownerOfRemoteUrl('git@github.com:some_owner/repo'), null);
        });
    });
});
