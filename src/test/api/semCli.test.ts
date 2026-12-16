import * as assert from 'assert';

import { parseSemConfig } from '../../api/semCli';

suite('sem CLI configuration', () => {
    test('Reads the active context and the host and token of each context', () => {
        const config = parseSemConfig(
            [
                'active-context: bar_semaphoreci_com',
                'contexts:',
                '    foo_semaphoreci_com:',
                '        auth:',
                '            token: foo-token',
                '        host: foo.semaphoreci.com',
                '    bar_semaphoreci_com:',
                '        auth:',
                '            token: "bar-token"',
                '        host: bar.semaphoreci.com',
                'editor: vim',
            ].join('\n'),
        );

        assert.deepStrictEqual(config, {
            activeContext: 'bar_semaphoreci_com',
            contexts: [
                { name: 'foo_semaphoreci_com', token: 'foo-token', host: 'foo.semaphoreci.com' },
                { name: 'bar_semaphoreci_com', token: 'bar-token', host: 'bar.semaphoreci.com' },
            ],
        });
    });

    test('Handles comments, escapes, flow style and quoted names', () => {
        const config = parseSemConfig(
            [
                'active-context: "a:b" # the one in use',
                'contexts:',
                '    "a:b":',
                '        auth: { token: "tab\\there" }',
                '        host: a.semaphoreci.com # trailing comment',
                '    numeric:',
                '        auth:',
                '            token: 123456',
            ].join('\n'),
        );

        assert.deepStrictEqual(config, {
            activeContext: 'a:b',
            contexts: [
                { name: 'a:b', token: 'tab\there', host: 'a.semaphoreci.com' },
                { name: 'numeric', token: '123456' },
            ],
        });
    });

    test('Only reads the token under auth', () => {
        const config = parseSemConfig(
            ['contexts:', '    foo:', '        token: stray', '        host: foo.example'].join(
                '\n',
            ),
        );

        assert.deepStrictEqual(config, { contexts: [{ name: 'foo', host: 'foo.example' }] });
    });

    test('Ignores a configuration of the wrong shape', () => {
        assert.deepStrictEqual(parseSemConfig('- a\n- b'), { contexts: [] });
        assert.deepStrictEqual(parseSemConfig('contexts: [a, b]'), { contexts: [] });
    });

    test('Throws on YAML that does not parse', () => {
        assert.throws(() => parseSemConfig('contexts: {'));
    });

    test('Gives no contexts for an empty file', () => {
        assert.deepStrictEqual(parseSemConfig(''), { contexts: [] });
        assert.deepStrictEqual(parseSemConfig('# nothing yet\n'), { contexts: [] });
    });
});
