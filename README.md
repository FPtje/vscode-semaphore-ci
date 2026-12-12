# Semaphore CI (unofficial)

Connect with Semaphore CI and show your build status, right in your editor!

Disclaimer: this extension is not affiliated with [Semaphore CI](https://semaphoreci.com) or the company behind it.

## Features

Show the most recent runs of the current checked out branch, with details showing status of individual blocks and jobs.

![Semaphore main view](./images/semaphore-ci-view.png)

Open the logs of a (failed) job and see where it goes wrong!

![Open job logs](./images/semaphore-ci-open-logs.png)

See and manage tag builds!

![See tag builds](./images/semaphore-ci-tags.png)

Get notifications of failed builds!

![Notification of failed build](images/semaphore-ci-notification-failed.png)

(Note: Can be configured to show for all builds, failing builds only, or never)

See CI status in status bar!

![CI Failed status](images/semaphore-ci-status-bar-failed.png)

(Note: red means CI failed)

Other notable features:

- View test result summaries
- Automatic refreshing
- Stop a running job
- Re-run Semaphore pipelines

## Extension Settings

This extension contributes the following settings:

- `semaphore-ci.organisations`: The list of organisations that you have access to.
- `semaphore-ci.autorefreshDelay`: The delay between automatic refreshes.
- `semaphore-ci.notifications`: When to show a notification once a pipeline finishes: `off`, `failures` (default) or `all`.

The API key is set with the "Semaphore CI: Set API Key" command, and kept in VS Code's secret storage (your operating system's keychain).

## Credits

- Semaphore logo taken from [gilbarbara/logos](https://github.com/gilbarbara/logos) ([LICENSE](https://github.com/gilbarbara/logos/blob/40f3135/LICENSE.txt)).
- Some other logos taken and modified from the [vscode/python](https://github.com/microsoft/vscode-python) extension ([LICENSE](https://github.com/microsoft/vscode-python/blob/1187381/LICENSE)).
- Branch logo taken and modified from the [gitkraken/vscode-gitlens](https://github.com/gitkraken/vscode-gitlens/tree/main/images/dark) extension ([LICENSE](https://github.com/gitkraken/vscode-gitlens/blob/main/LICENSE)).

## Release Notes

See [CHANGELOG](./CHANGELOG.md).
