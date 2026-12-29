/**
 * The global sidebar and the AI workspace are separate React islands, so they
 * coordinate through small window events instead of sharing React context.
 */
export const AI_EVENTS = {
  selectConversation: 'lumia:ai-select-conversation',
  newConversation: 'lumia:ai-new-conversation',
  conversationDeleted: 'lumia:ai-conversation-deleted',
  conversationChanged: 'lumia:ai-conversation-changed',
  conversationsChanged: 'lumia:conversations-changed',
  streaming: 'lumia:ai-streaming',
  approvalsChanged: 'lumia:approvals-changed',
  modelsChanged: 'lumia:models-changed',
} as const;
