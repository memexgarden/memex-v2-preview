import { parentPort, workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";

// Run the namespace bundle without forwarding functions to the hosted tiers.
const { createSelfHostedServer, loadSelfHostedServerConfig } = await import(
  pathToFileURL(workerData.entry).href
);
const server = createSelfHostedServer(loadSelfHostedServerConfig());
server.once("request", (_, response) => {
  response.once("close", () => parentPort.postMessage("closed", []));
});
server.listen(0, "127.0.0.1", () =>
  parentPort.postMessage(server.address().port, []),
);
