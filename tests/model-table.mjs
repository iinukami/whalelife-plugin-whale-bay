/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Only the latest model input belongs to this decision. History can contain previous games.
export function readModelTable(messages, {raw = false} = {}) {
  const last = messages.at(-1);
  if (last?.role === 'tool') {
    const envelope = JSON.parse(last.content);
    assert.equal(envelope.ok, true);
    return envelope.result?.mode ? (raw ? envelope.result : decodeTable(envelope.result)) : null;
  }
  if (last?.role !== 'user' || typeof last.content !== 'string' ||
      !last.content.startsWith('【本轮插件临时输入，不是真人发言，不作为经历保存】\n来源：')) return null;
  // taskReference() appends its opening marker, a description, one JSON line, and the closing marker.
  const lines = last.content.split('\n');
  if (lines.at(-4) !== '【临时任务参考资料 · JSON 引用开始】' ||
      lines.at(-1) !== '【临时任务参考资料 · JSON 引用结束】') return null;
  const data = JSON.parse(lines.at(-2));
  // A speech task carries the result and recent utterances directly; it has no game action menu.
  if (data?.结果 && Array.isArray(data.最近桌聊)) return data;
  if (!data?.mode || !data.view || !Array.isArray(data.events)) return null;
  return raw ? data : decodeTable(data);
}

// A model double reads the same field legend, allowed values and descriptions
// available in the packet. Never reconstruct missing choices from the engine.
export function decodeTable(table) {
  const {actionEventFields, events, view} = table;
  const decodedEvents = events.map(event => Array.isArray(event)
    ? {kind:'action',...Object.fromEntries(event.map((value,i) => [actionEventFields[i],value]))} : event);
  if (!view.actionOptions) return {...table,events:decodedEvents};
  const {values, allowed, details = []} = view.actionOptions;
  const meanings = new Map(values);
  const actions = [...view.actions];
  for (const [base,options] of allowed) {
    const basic = view.actions.find(action => action.id === base);
    assert.ok(basic);
    for (const value of options) {
      assert.ok(meanings.has(value));
      const detail = details.find(([baseId,choice]) => baseId === base && choice === value);
      actions.push({id:base + '@' + value,label:detail?.[2] ?? basic.label + '，' + meanings.get(value)});
    }
  }
  return {...table,events:decodedEvents,view:{...view,actions}};
}

export function requestModelTable() {
  return {text:'', usage:{}, toolCalls:[{id:randomUUID(), name:'games_table_now', arguments:'{}'}]};
}
