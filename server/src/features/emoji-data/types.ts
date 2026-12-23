export interface EmojiDataProxyLogicInterface {
  proxy(request: Request): Promise<Response>;
}
