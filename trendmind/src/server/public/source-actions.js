// Logic lỗi của màn Nguồn (thuần, không đụng DOM) để test được bằng node.
// Lỗi lưu trong state và được vẽ lại sau mỗi lần render, nên không bị mất khi reload() thay DOM.
export function createErrorState() {
  let msg = '';
  return { get: () => msg, set: (m) => { msg = m ? String(m) : ''; } };
}

// action(): trả chuỗi lỗi (hiện cho người dùng) | null | undefined (thành công); ném lỗi cũng được hiện.
// reload(): vẽ lại màn; nếu reload lỗi thì lỗi đó được hiện, không ném ra ngoài. Không bao giờ reject.
export async function performAction(state, action, reload) {
  state.set('');
  try { const err = await action(); if (err) state.set(err); } catch (e) { state.set(e?.message ?? e); }
  try { await reload(); } catch (e) { state.set(`${state.get() ? `${state.get()} | ` : ''}Không tải lại được: ${e?.message ?? e}`); }
  return state.get() === '';
}
