import type {
  AddContentToViewInput,
  AddContentToViewOutput,
  CreateViewInput,
  CreateViewOutput,
  DeleteSharedViewLinkInput,
  DeleteSharedViewLinkOutput,
  DeleteViewInput,
  DeleteViewOutput,
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
  GetViewInput,
  GetViewOutput,
  JoinViewInput,
  JoinViewOutput,
  ListViewsInput,
  ListViewsOutput,
  RemoveContentFromViewInput,
  RemoveContentFromViewOutput,
  ShareViewInput,
  ShareViewOutput,
  UpdateViewInput,
  UpdateViewOutput,
} from "@app/common/features/views/types";
import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const createViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const updateViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const deleteViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const getViewOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  anonymousAccessAllowed: true,
};

export const joinViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const listViewsOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
};

export const shareViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const deleteSharedViewLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const executeViewSearchOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export const addContentToViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const removeContentFromViewOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const createView = (
  input: CreateViewInput,
  deps: FunctionHandlerDeps,
): Promise<CreateViewOutput> =>
  runHandlerEffect(
    deps.viewsWorkflow.createView(input, deps.userId),
    deps.request,
  );

export const updateView = (
  input: UpdateViewInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateViewOutput> =>
  runHandlerEffect(
    deps.viewsWorkflow.updateView(input, deps.userId),
    deps.request,
  );

export const deleteView = (
  input: DeleteViewInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteViewOutput> =>
  runHandlerEffect(
    deps.viewsWorkflow.deleteView(input, deps.userId),
    deps.request,
  );

export const getView = (
  input: GetViewInput,
  deps: FunctionHandlerDeps,
): Promise<GetViewOutput> =>
  runHandlerEffect(
    deps.viewsWorkflow.getView(input, deps.userId),
    deps.request,
  );

export const joinView = (
  input: JoinViewInput,
  deps: FunctionHandlerDeps,
): Promise<JoinViewOutput> => deps.viewsWorkflow.joinView(input, deps.userId);

export const listViews = (
  _input: ListViewsInput,
  deps: FunctionHandlerDeps,
): Promise<ListViewsOutput> =>
  runHandlerEffect(deps.viewsWorkflow.listViews(deps.userId), deps.request);

export const shareView = (
  input: ShareViewInput,
  deps: FunctionHandlerDeps,
): Promise<ShareViewOutput> =>
  runHandlerEffect(deps.viewsWorkflow.shareView(input, deps), deps.request);

export const deleteSharedViewLink = (
  input: DeleteSharedViewLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedViewLinkOutput> =>
  deps.viewsWorkflow.deleteSharedViewLink(input, deps.userId);

export const executeViewSearch = (
  input: ExecuteViewSearchInput,
  deps: FunctionHandlerDeps,
): Promise<ExecuteViewSearchOutput> =>
  runHandlerEffect(
    deps.viewsWorkflow.executeViewSearch(input, deps),
    deps.request,
  );

export const addContentToView = (
  input: AddContentToViewInput,
  deps: FunctionHandlerDeps,
): Promise<AddContentToViewOutput> =>
  deps.viewsWorkflow.addContentToView(input, deps.userId);

export const removeContentFromView = (
  input: RemoveContentFromViewInput,
  deps: FunctionHandlerDeps,
): Promise<RemoveContentFromViewOutput> =>
  deps.viewsWorkflow.removeContentFromView(input, deps.userId);
