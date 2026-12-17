/** One row of the conversation_summary view. */
export type ConversationSummary = {
  id: string;
  channel: string;
  is_test: boolean;
  started_at: string;
  last_at: string | null;
  message_count: number;
  first_message: string | null;
  from_page: string | null;
  booked: boolean;
  enquiry: boolean;
  blocked: number;
  fallbacks: number;
  failed: boolean;
  cost_usd: number;
};

/** One row of the model_usage_daily view. */
export type UsageDay = {
  day: string;
  purpose: string;
  model: string;
  calls: number;
  cost_usd: number;
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
};
