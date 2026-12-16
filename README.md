# Semaphore CI (unofficial)

Connect with Semaphore CI and show your build status, right in your editor!

Disclaimer: this extension is not affiliated with [Semaphore CI](https://semaphoreci.com) or the company behind it.

## Features

<table>
  <tr>
    <th width="40%">Recent builds of your branch</th>
    <th width="60%">Job logs</th>
  </tr>
  <tr>
    <td valign="top">
      See the most recent runs of the checked out branch, down to the status of each block and job.
    </td>
    <td valign="top">
      Open the logs of a (failed) job and see where it goes wrong!
    </td>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="images/semaphore-ci-view.png" alt="Recent builds of the current branch" height="400">
    </td>
    <td align="center" valign="top">
      <img src="images/semaphore-ci-open-logs.png" alt="Logs of a failed job" height="400">
    </td>
  </tr>
</table>

<table>
  <tr>
    <th width="45%">Tag builds</th>
    <th width="55%">Build notifications</th>
  </tr>
  <tr>
    <td valign="top">
      See and manage the builds of your tags.
    </td>
    <td valign="top">
      Get notified when a build fails, and see the CI status of your branch in the status bar.
      Notifications can be shown for all builds, failing builds only, or never.
    </td>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="images/semaphore-ci-tags.png" alt="Tag builds" width="388">
    </td>
    <td align="center" valign="top">
      <img src="images/semaphore-ci-notification-failed.png" alt="Notification of a failed build" width="451">
      <br><br>
      <img src="images/semaphore-ci-status-bar-failed.png" alt="Failed build in the status bar" width="340"> /
      <img src="images/semaphore-ci-status-bar-success.png" alt="Successful build in the status bar" width="75">
    </td>
  </tr>
</table>

Also:

- View test result summaries
- Automatic refreshing
- Stop a running job
- Re-run Semaphore pipelines

## Extension Settings

This extension contributes the following settings:

- `semaphore-ci.organisations`: Organisations that are not found automatically. Usually this can stay empty, see below.
- `semaphore-ci.autorefreshDelay`: The delay between automatic refreshes.
- `semaphore-ci.notifications`: When to show a notification once a pipeline finishes: `off`, `failures` (default) or `all`.

The API key is set with the "Semaphore CI: Set API Key" command, and kept in VS Code's secret storage (your operating system's keychain). If you use the [sem CLI](https://docs.semaphore.io/reference/semaphore-cli) and have run `sem connect`, its token becomes the API key when none is set.

Semaphore's API cannot list the organisations of an API key, so the extension finds them itself. It tries the owners in the git remotes of the open folders (`github.com/foo/repo` → `foo`) and the organisations the sem CLI is connected to, and keeps those the API key has access to. When your organisation has a different name, add its name or URL to the `semaphore-ci.organisations` setting.

## Credits

- Semaphore logo taken from [gilbarbara/logos](https://github.com/gilbarbara/logos) ([LICENSE](https://github.com/gilbarbara/logos/blob/40f3135/LICENSE.txt)).
- Some other logos taken and modified from the [vscode/python](https://github.com/microsoft/vscode-python) extension ([LICENSE](https://github.com/microsoft/vscode-python/blob/1187381/LICENSE)).
- Branch logo taken and modified from the [gitkraken/vscode-gitlens](https://github.com/gitkraken/vscode-gitlens/tree/main/images/dark) extension ([LICENSE](https://github.com/gitkraken/vscode-gitlens/blob/main/LICENSE)).

## Release Notes

See [CHANGELOG](./CHANGELOG.md).
