import type { ChannelStreamSnapshot } from "@slock-lite/shared";

type SnapshotListener = (snapshot: ChannelStreamSnapshot) => void;

const listenersByChannel = new Map<string, Set<SnapshotListener>>();

export function subscribeToChannelSnapshots(channelId: string, listener: SnapshotListener) {
  const listeners = listenersByChannel.get(channelId) ?? new Set<SnapshotListener>();
  listeners.add(listener);
  listenersByChannel.set(channelId, listeners);

  return () => {
    const current = listenersByChannel.get(channelId);

    if (!current) {
      return;
    }

    current.delete(listener);

    if (current.size === 0) {
      listenersByChannel.delete(channelId);
    }
  };
}

export function publishChannelSnapshot(snapshot: ChannelStreamSnapshot) {
  const listeners = listenersByChannel.get(snapshot.channelId);

  if (!listeners || listeners.size === 0) {
    return;
  }

  for (const listener of listeners) {
    listener(snapshot);
  }
}
