import { parentPort, workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";

// Run the namespace bundle without forwarding functions to the hosted tiers.
const { createSelfHostedServer, loadSelfHostedServerConfig } = await import(
  pathToFileURL(workerData.entry).href
);
const server = createSelfHostedServer(loadSelfHostedServerConfig());
server.on("request", (request, response) => {
  response.once("close", () =>
    parentPort.postMessage(request.headers["x-test-request-id"], []),
  );
});
server.listen(0, "127.0.0.1", () =>
  parentPort.postMessage(server.address().port, []),
);
