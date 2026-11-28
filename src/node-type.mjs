// The stored node type stays '实施动作' (data, exports and rules depend on it);
// the interface calls it 任务. Imports accept either word.
export const ACTION_NODE_TYPE = '实施动作';
export const nodeTypeLabel = value => value === ACTION_NODE_TYPE ? '任务' : value;
export const normalizeNodeType = value => value === '任务' ? ACTION_NODE_TYPE : value;
