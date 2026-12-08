import { useEffect, useMemo, useState } from 'react';
import type { MoodboardDocument } from '../../types/moodboard';

const AVATAR_COLORS = ['#835C45', '#53695A', '#72617C', '#42677B', '#906F37'];
export function avatarColor(value: string) {
  return AVATAR_COLORS[[...value].reduce((sum, c) => sum + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
}

export function MoodAvatar({ name, color, online, showStatus = false }: {
  name: string; color?: string; online?: boolean; showStatus?: boolean;
}) {
  const initials = Array.from(name.trim().split(/[\s_-]+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase()).join('') || '·';
  const label = showStatus ? name + (online ? ' · онлайн' : ' · не в сети') : name;
  return <span className="mood-avatar" style={{ background: color ?? avatarColor(name) }} role="img" aria-label={label} title={label}>
    {initials}{showStatus && <i data-online={!!online} />}
  </span>;
}

type ChatPerson = { id: string; name: string; color?: string };
export function useMoodboardRoster(actor: ChatPerson, document: MoodboardDocument) {
  return useMemo(() => {
    const people = new Map<string, ChatPerson>([[actor.id, actor]]);
    for (const board of Object.values(document.boards)) {
      for (const message of board.messages) {
        const id = message.authorId ?? message.author;
        if (!people.has(id)) people.set(id, { id, name: message.author, color: message.color });
      }
      for (const item of board.items) {
        if (!item.author) continue;
        const id = item.authorId ?? item.author;
        if (!people.has(id)) people.set(id, { id, name: item.author, color: item.authorColor });
      }
    }
    return [...people.values()];
  }, [actor.id, actor.name, actor.color, document.boards]);
}

export function boardThreads(document: MoodboardDocument, root: string) {
  const queue = [[root]];
  const threads: { id: string; path: string[]; title: string; depth: number }[] = [];
  while (queue.length) {
    const path = queue.shift()!;
    const board = document.boards[path[path.length - 1]];
    threads.push({ id: board.id, path, title: board.name, depth: path.length - 1 });
    for (const item of board.items) if (item.childId && document.boards[item.childId]) queue.push([...path, item.childId]);
  }
  return threads;
}

type SeenMessages = Record<string, number>;
export function useSeenMessages(projectId: string | undefined, actorId: string, boardId: string, lastMessage: number, visible: boolean) {
  const key = 'sketchbox.moodboard.seen.' + actorId + '.' + projectId;
  function readSeen(): SeenMessages {
    try { return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; }
    catch { return {}; }
  }
  const [state, setState] = useState(() => ({ key, seen: readSeen() }));
  const seen = state.key === key ? state.seen : readSeen();
  useEffect(() => {
    if (visible && lastMessage > (seen[boardId] ?? 0)) {
      const next = { ...seen, [boardId]: lastMessage };
      setState({ key, seen: next });
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the session state. */ }
    }
  }, [boardId, key, lastMessage, seen, visible]);
  return seen;
}
