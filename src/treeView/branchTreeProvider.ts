import * as types from '../api/types';
import { SemaphoreTreeProvider } from './treeProvider';
import { SemaphoreTreeItem, WorkspaceDirectoryTreeItem } from './treeItems';

/** The provider for the branch tree view: shows the pipelines of the selected branch of every
 * workspace folder. */
export class SemaphoreBranchProvider extends SemaphoreTreeProvider {
    protected getProjectItems(
        folder: WorkspaceDirectoryTreeItem,
        project: types.OrganisationProject,
    ): Promise<SemaphoreTreeItem[]> {
        return this.getPipelineItems(project, folder.branch);
    }
}
