export type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface X402ToolsActionProviderOptions {
  baseUrl?: string;
  fetch?: FetchLike;
  paid?: boolean;
  paymentFetch?: FetchLike;
}

export interface AgentKitAction {
  name: string;
  description: string;
  schema: {
    parse(args: unknown): Record<string, unknown>;
    safeParse(args: unknown): { success: boolean; data?: Record<string, unknown>; error?: unknown };
  };
  invoke(args: Record<string, unknown>): Promise<string>;
}

export interface X402ToolsActionProvider {
  name: string;
  supportsNetwork(network?: unknown): boolean;
  getActions(walletProvider?: unknown): AgentKitAction[];
}

export declare const DEFAULT_BASE_URL: string;
export declare const AFFILIATION_NOTICE: string;

export declare function x402ToolsActionProvider(
  options?: X402ToolsActionProviderOptions
): X402ToolsActionProvider;
