import * as requests from './requests';

import * as treeView from './treeView';

/**
 * The provider for the branch tree view. This class runs the requests to semaphore and
 * translates them to tree view elements.
 */
export class SemaphoreBranchProvider extends treeView.SemaphoreTreeProvider {
    protected async buildTree() {
        this.isRefreshing = true;
        const workspaceFolders = await this.getWorkspaceFolders();

        this.trackSelectedPipelines();

        for (const workspaceFolder of workspaceFolders) {
            workspaceFolder.children = await this.getPipelines(workspaceFolder);

            const promises: Promise<any>[] = [];
            for (const pipelineTreeItem of workspaceFolder.children) {
                if (pipelineTreeItem instanceof treeView.NoSuitableProjectTreeItem) {
                    break;
                }

                if (pipelineTreeItem instanceof treeView.PipelineTreeItem) {
                    const pipelineId = pipelineTreeItem.pipeline.ppl_id;
                    // Optimization: Do not load pipeline details if the item is not expanded in the
                    // tree view.
                    if (!this.expandedPipelines.has(pipelineId)) {
                        continue;
                    }

                    promises.push(
                        this.getPipelineDetails(pipelineTreeItem).then((children) => {
                            pipelineTreeItem.children = children;
                        }),
                    );
                }
            }
            await Promise.all(promises);
        }

        this.tree = workspaceFolders;
        this.isRefreshing = false;
    }

    async getPipelines(
        element: treeView.WorkspaceDirectoryTreeItem,
    ): Promise<treeView.SemaphoreTreeItem[]> {
        const project = await this.getProjectOfWorkspaceFolder(element);

        if (!project) {
            return [new treeView.NoSuitableProjectTreeItem()];
        }
        const organisation = project.organisation;
        const projectId = project.project.metadata.id;

        const pipelines = await requests.getPipelines(organisation, projectId, element.branch);

        return pipelines.map((pipeline) => new treeView.PipelineTreeItem(project, pipeline));
    }
}
