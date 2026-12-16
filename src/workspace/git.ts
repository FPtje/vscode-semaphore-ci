import type { SimpleGit } from 'simple-git';

/** The fetch URLs of the remotes of a git repository. Empty when the folder is not a git
 * repository. */
export async function remoteUrls(gitRepo: SimpleGit): Promise<string[]> {
    if (!(await gitRepo.checkIsRepo())) {
        return [];
    }

    const remotes = await gitRepo.getRemotes(true);
    return remotes.map((remote) => remote.refs.fetch);
}
