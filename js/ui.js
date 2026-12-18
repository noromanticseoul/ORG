// 작은 DOM 도우미. innerHTML 을 쓰지 않고 텍스트는 항상 텍스트 노드로 넣는다.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

/** 토글 버튼 묶음 */
export function segmented(options, value, onChange) {
  const wrap = el('div', { class: 'seg', role: 'group' });
  for (const o of options) {
    const b = el('button', { type: 'button', 'aria-pressed': String(o.value === value) }, o.text);
    b.addEventListener('click', () => { if (o.value !== value) onChange(o.value); });
    wrap.append(b);
  }
  return wrap;
}
