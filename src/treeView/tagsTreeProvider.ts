import * as requests from '../api/requests';
import * as types from '../api/types';
import { SemaphoreTreeProvider } from './treeProvider';
import { SemaphoreTreeItem, TagTreeItem, WorkspaceDirectoryTreeItem } from './treeItems';

/** The provider for the tags tree view: shows the tags of the project of every workspace folder,
 * with the pipelines that ran for them. */
export class SemaphoreTagsProvider extends SemaphoreTreeProvider {
    protected readonly folderDescription = 'tags';

    protected async getProjectItems(
        _folder: WorkspaceDirectoryTreeItem,
        project: types.OrganisationProject,
    ): Promise<SemaphoreTreeItem[]> {
        const tagReferences = await requests.getTags(
            project.organisation,
            project.project.metadata.id,
        );
        const tagItems = tagReferences.map((tag) => new TagTreeItem(project, tag));

        await Promise.all(tagItems.map((tagItem) => this.loadTagChildren(tagItem)));
        return tagItems;
    }

    /** Populate a tag with its pipelines. */
    private async loadTagChildren(tagItem: TagTreeItem) {
        const branchName = `${requests.TAG_REF_PREFIX}${tagItem.tagReference.tagName}`;
        tagItem.children = await this.getPipelineItems(tagItem.project, branchName);

        // Show the status of the first pipeline as the icon of the tag.
        if (tagItem.children.length > 0) {
            tagItem.iconPath = tagItem.children[0].iconPath;
        }
    }
}
