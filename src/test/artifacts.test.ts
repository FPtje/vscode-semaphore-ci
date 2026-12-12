import * as assert from 'assert';
import * as zlib from 'zlib';

import * as artifacts from '../semaphore/artifacts';

suite('Artifact decompression', () => {
    const json = '{"testResults": []}';

    test('Gzipped bytes are decompressed', async () => {
        const result = await artifacts.decompressIfGzipped(zlib.gzipSync(Buffer.from(json)));
        assert.strictEqual(result.toString('utf8'), json);
    });

    test('Plain bytes are returned as is', async () => {
        const result = await artifacts.decompressIfGzipped(Buffer.from(json));
        assert.strictEqual(result.toString('utf8'), json);
    });

    test('Empty bytes are returned as is', async () => {
        const result = await artifacts.decompressIfGzipped(Buffer.alloc(0));
        assert.strictEqual(result.length, 0);
    });
});
