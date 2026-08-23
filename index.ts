import { registerExternalJobProvider } from "pi-subagents/external-job-provider";

import { createCursorCloudProvider } from "./src/provider.ts";

interface CommandContext {
  ui: {
    notify(message: string, level?: "info" | "warning" | "error"): void;
  };
}
interface PiExtensionApi {
  registerCommand(
    name: string,
    command: {
      description: string;
      handler(args: string, context: CommandContext): Promise<void> | void;
    },
  ): void;
}

export { CursorCloudClient, CursorCloudApiError } from "./src/client.ts";
export { createCursorCloudProvider, decodeProviderJobId } from "./src/provider.ts";
export type * from "./src/types.ts";

export default function registerCursorCloudExtension(pi: PiExtensionApi): void {
  const provider = createCursorCloudProvider();
  registerExternalJobProvider(provider);

  pi.registerCommand("cursor-cloud-cancel", {
    description: "Cancel a Cursor Cloud Agent run by its provider job ID",
    handler: async (args, context) => {
      const providerJobId = args.trim();
      if (!providerJobId) {
        context.ui.notify("Usage: /cursor-cloud-cancel <provider-job-id>", "error");
        return;
      }

      try {
        await provider.cancel(providerJobId);
        context.ui.notify(`Cancellation requested for ${providerJobId}.`, "info");
      } catch (error) {
        context.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });

  pi.registerCommand("cursor-cloud-models", {
    description: "List model IDs currently exposed by the Cursor Cloud Agents API",
    handler: async (_args, context) => {
      try {
        const models = await provider.listModels();
        const message = models.length === 0
          ? "Cursor returned no explicit models. Omit the model option to use the configured default."
          : models.map((model) => `${model.id}: ${model.displayName}`).join("\n");
        context.ui.notify(message, "info");
      } catch (error) {
        context.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
}
