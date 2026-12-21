import { TweetContentEntity } from "../../page-interactions/types";

export type FetchTweetInput = {
  tweetId: string;
};

export type FetchTweetOutput = TweetContentEntity;
