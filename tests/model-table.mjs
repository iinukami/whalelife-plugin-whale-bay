/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Only the latest model input belongs to this decision. History can contain previous games.
export function readModelTable(messages) {
  const last = messages.at(-1);
  if (last?.role === 'tool') {
    const envelope = JSON.parse(last.content);
    assert.equal(envelope.ok, true);
    return envelope.result?.mode ? envelope.result : null;
  }
  if (last?.role !== 'user' || typeof last.content !== 'string' ||
      !last.content.startsWith('【本轮插件临时输入，不是真人发言，不作为经历保存】\n来源：')) return null;
  // taskReference() appends its opening marker, a description, one JSON line, and the closing marker.
  const lines = last.content.split('\n');
  if (lines.at(-4) !== '【临时任务参考资料 · JSON 引用开始】' ||
      lines.at(-1) !== '【临时任务参考资料 · JSON 引用结束】') return null;
  const data = JSON.parse(lines.at(-2));
  return data?.mode && data.view && Array.isArray(data.events) ? data : null;
}

export function requestModelTable() {
  return {text:'', usage:{}, toolCalls:[{id:randomUUID(), name:'games_table_now', arguments:'{}'}]};
}
