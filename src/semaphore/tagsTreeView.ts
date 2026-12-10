import * as requests from './requests';
import * as vscode from 'vscode';

import * as treeView from './treeView';
import * as types from './types';

/**
 * The provider for the tags tree view. This class runs the requests to semaphore and
 * translates them to tree view elements.
 */
export class SemaphoreTagsProvider extends treeView.SemaphoreTreeProvider {
    protected async buildTree() {
        this.isRefreshing = true;
        const workspaceFolders = await this.getWorkspaceFolders();

        this.trackSelectedPipelines();

        for (const workspaceFolder of workspaceFolders) {
            workspaceFolder.description = 'tags';
            workspaceFolder.children = await this.getTags(workspaceFolder);

            const promises: Promise<any>[] = [];
            for (const tagTreeItem of workspaceFolder.children) {
                if (tagTreeItem instanceof treeView.NoSuitableProjectTreeItem) {
                    break;
                }

                if (tagTreeItem instanceof TagTreeItem) {
                    promises.push(this.buildTagChildren(tagTreeItem));
                }
            }
            await Promise.all(promises);
        }

        this.tree = workspaceFolders;
        this.isRefreshing = false;
    }

    protected getChildrenOfCustomItem(
        element: treeView.SemaphoreTreeItem,
    ): vscode.ProviderResult<treeView.SemaphoreTreeItem[]> {
        if (element instanceof TagTreeItem) {
            return element.children;
        }
        return [];
    }

    /** Populate a tag with its pipelines, and with the pipeline details of
     * the pipelines that are expanded in the tree view. */
    private async buildTagChildren(tagTreeItem: TagTreeItem) {
        const pipelineItems = await this.getPipelines(tagTreeItem);
        tagTreeItem.children = pipelineItems;

        // Show the status of the first pipeline as the icon of the tag.
        if (pipelineItems.length > 0) {
            tagTreeItem.iconPath = pipelineItems[0].iconPath;
        }

        // Optimization: Do not load pipeline details if the item is not expanded in the tree view.
        const pipelinePromises = pipelineItems
            .filter((pipelineItem) => this.expandedPipelines.has(pipelineItem.pipeline.ppl_id))
            .map((pipelineItem) =>
                this.getPipelineDetails(pipelineItem).then((children) => {
                    pipelineItem.children = children;
                }),
            );
        await Promise.all(pipelinePromises);
    }

    async getTags(
        element: treeView.WorkspaceDirectoryTreeItem,
    ): Promise<treeView.SemaphoreTreeItem[]> {
        const project = await this.getProjectOfWorkspaceFolder(element);

        if (!project) {
            return [new treeView.NoSuitableProjectTreeItem()];
        }

        const organisation = project.organisation;
        const projectId = project.project.metadata.id;

        const tagReferences = await requests.getTags(organisation, projectId);
        const tagTreeItems: TagTreeItem[] = [];
        for (const tagReference of tagReferences) {
            tagTreeItems.push(new TagTreeItem(project, tagReference));
        }

        return tagTreeItems;
    }

    async getPipelines(element: TagTreeItem): Promise<treeView.PipelineTreeItem[]> {
        const project = element.project;
        const organisation = project.organisation;
        const projectId = project.project.metadata.id;
        const branchName = `refs/tags/${element.tagReference.tagName}`;

        const pipelines = await requests.getPipelines(organisation, projectId, branchName);
        return pipelines.map((pipeline) => new treeView.PipelineTreeItem(project, pipeline));
    }
}

/** Represents a tag in the tags tree view */
export class TagTreeItem extends treeView.SemaphoreTreeItem {
    public children: treeView.PipelineTreeItem[] = [];

    constructor(
        public readonly project: types.OrganisationProject,
        public readonly tagReference: types.TagReference,
    ) {
        super(tagReference.tagName, vscode.TreeItemCollapsibleState.Collapsed);
    }
}
