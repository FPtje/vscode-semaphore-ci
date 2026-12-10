import * as path from 'path';
import Mocha from 'mocha';
import { glob } from 'glob';

export function run(): Promise<void> {
    // The extension formats timestamps in the local timezone. Pin the timezone to UTC so
    // that tests asserting on formatted times are deterministic.
    process.env.TZ = 'UTC';

    // Create the mocha test
    const mocha = new Mocha({
        ui: 'tdd',
        color: true,
    });

    const testsRoot = path.resolve(__dirname, '..');

    return new Promise((c, e) => {
        glob('**/**.test.js', { cwd: testsRoot })
            .then((files: string[]) => {
                files.forEach((f: string) => mocha.addFile(path.resolve(testsRoot, f)));

                try {
                    mocha.run((failures: number) => {
                        if (failures > 0) {
                            e(new Error(`${failures} tests failed.`));
                        } else {
                            c();
                        }
                    });
                } catch (err) {
                    console.error(err);
                    e(err);
                }
            })
            .catch((err: Error) => e(err));
    });
}
