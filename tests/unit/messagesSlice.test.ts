import { describe, it, expect } from "vitest";
import messagesReducer, {
  messageOptimisticAdded,
  messageRetryQueued,
  messageSendSucceeded,
  messageSendFailed,
  messageReceived,
  messagesResynced,
  messagesDelivered,
  messagesMarkedRead,
  messageEdited,
  messageDeleted,
  messageReacted,
  fetchMessagesThunk,
  selectMessagesForConversation,
  selectConversationMeta,
  selectLastSeenMessageId,
  type UIMessage,
} from "@/features/messages/messagesSlice";
import type { MessagePayload } from "@/types/socket-events";
import type { RootState } from "@/store";

describe("messagesSlice Reducer & Selectors", () => {
  const convId = "conv-100";
  const senderId = "user-alice";

  it("handles optimistic send → ack confirmation → echo dedupe", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    // 1. Optimistic send added
    const tempId = "temp-uuid-001";
    const optimisticMsg: UIMessage = {
      _id: tempId,
      tempId,
      conversationId: convId,
      sender: senderId,
      text: "Optimistic hello",
      readBy: [senderId],
      status: "sent",
      deliveryStatus: "sending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state = messagesReducer(state, messageOptimisticAdded(optimisticMsg));

    expect(state.entities[tempId]).toBeDefined();
    expect(state.entities[tempId]?.deliveryStatus).toBe("sending");
    expect(state.ids).toContain(tempId);

    // 2. Ack confirmation arrived with real server _id
    const realMsg: MessagePayload = {
      _id: "server-id-999",
      conversationId: convId,
      sender: senderId,
      text: "Optimistic hello",
      readBy: [senderId],
      status: "sent",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state = messagesReducer(
      state,
      messageSendSucceeded({ tempId, message: realMsg })
    );

    // tempId should be removed from entities
    expect(state.entities[tempId]).toBeUndefined();
    expect(state.ids).not.toContain(tempId);

    // real server message should be present with deliveryStatus: "sent"
    expect(state.entities["server-id-999"]).toBeDefined();
    expect(state.entities["server-id-999"]?.deliveryStatus).toBe("sent");
    expect(state.ids.length).toBe(1);

    // 3. Socket echo/broadcast (message:new) arrives with the same message
    state = messagesReducer(state, messageReceived(realMsg));

    // Echo should deduplicate and NOT add another item
    expect(state.ids.length).toBe(1);
    expect(state.ids[0]).toBe("server-id-999");
  });

  it("handles optimistic send failure → marks status as failed", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    const tempId = "temp-fail-002";
    const optimisticMsg: UIMessage = {
      _id: tempId,
      tempId,
      conversationId: convId,
      sender: senderId,
      text: "This will fail",
      readBy: [senderId],
      status: "sent",
      deliveryStatus: "sending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state = messagesReducer(state, messageOptimisticAdded(optimisticMsg));
    expect(state.entities[tempId]?.deliveryStatus).toBe("sending");

    // Ack failure
    state = messagesReducer(
      state,
      messageSendFailed({ tempId, error: "Network disconnected" })
    );

    expect(state.entities[tempId]?.deliveryStatus).toBe("failed");
  });

  it("handles fetchMessagesThunk.fulfilled to prepend older messages without duplicates", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    // Existing messages (newer)
    const m3: MessagePayload = {
      _id: "msg-3",
      conversationId: convId,
      sender: "user-bob",
      text: "Recent message 3",
      readBy: ["user-bob"],
      status: "sent",
      createdAt: "2026-11-22T10:02:00.000Z",
      updatedAt: "2026-11-22T10:02:00.000Z",
    };
    const m4: MessagePayload = {
      _id: "msg-4",
      conversationId: convId,
      sender: "user-alice",
      text: "Recent message 4",
      readBy: ["user-alice"],
      status: "sent",
      createdAt: "2026-11-22T10:03:00.000Z",
      updatedAt: "2026-11-22T10:03:00.000Z",
    };

    state = messagesReducer(state, messageReceived(m3));
    state = messagesReducer(state, messageReceived(m4));
    expect(state.ids.length).toBe(2);

    // Fetch older history (m1, m2)
    const olderAction = {
      type: fetchMessagesThunk.fulfilled.type,
      payload: {
        conversationId: convId,
        messages: [
          {
            _id: "msg-1",
            conversationId: convId,
            sender: "user-alice",
            text: "Oldest message 1",
            readBy: ["user-alice"],
            status: "sent" as const,
            deliveryStatus: "sent" as const,
            createdAt: "2026-11-22T10:00:00.000Z",
            updatedAt: "2026-11-22T10:00:00.000Z",
          },
          {
            _id: "msg-2",
            conversationId: convId,
            sender: "user-bob",
            text: "Older message 2",
            readBy: ["user-bob"],
            status: "sent" as const,
            deliveryStatus: "sent" as const,
            createdAt: "2026-11-22T10:01:00.000Z",
            updatedAt: "2026-11-22T10:01:00.000Z",
          },
        ],
        nextCursor: "2026-11-22T10:00:00.000Z",
        hasMore: true,
      },
    };

    state = messagesReducer(state, olderAction);

    expect(state.ids.length).toBe(4);

    // Select messages for conversation and verify strict chronological order
    const mockRootState = { messages: state } as unknown as RootState;
    const sorted = selectMessagesForConversation(mockRootState, convId);

    expect(sorted.map((m) => m._id)).toEqual(["msg-1", "msg-2", "msg-3", "msg-4"]);

    // Verify pagination metadata
    const meta = selectConversationMeta(mockRootState, convId);
    expect(meta.hasMore).toBe(true);
    expect(meta.nextCursor).toBe("2026-11-22T10:00:00.000Z");
  });

  it("supports retry queueing, resync merging without duplicates, and selectLastSeenMessageId", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    // Existing persisted message
    state = messagesReducer(
      state,
      messageReceived({
        _id: "670000000000000000000001",
        conversationId: convId,
        sender: senderId,
        text: "Delivered earlier",
        readBy: [senderId],
        status: "sent",
        createdAt: "2026-11-22T10:00:00.000Z",
        updatedAt: "2026-11-22T10:00:00.000Z",
      })
    );

    // Failed optimistic message waiting for retry
    const failedClientId = "cli-retry-001";
    state = messagesReducer(
      state,
      messageOptimisticAdded({
        _id: failedClientId,
        tempId: failedClientId,
        clientMessageId: failedClientId,
        conversationId: convId,
        sender: senderId,
        text: "Retry me",
        readBy: [senderId],
        status: "sent",
        deliveryStatus: "failed",
        createdAt: "2026-11-22T10:01:00.000Z",
        updatedAt: "2026-11-22T10:01:00.000Z",
      })
    );

    // selectLastSeenMessageId ignores failed/optimistic entries
    expect(selectLastSeenMessageId({ messages: state }, convId)).toBe(
      "670000000000000000000001"
    );

    // Re-queueing retry restores sending state
    state = messagesReducer(state, messageRetryQueued({ tempId: failedClientId }));
    expect(state.entities[failedClientId]?.deliveryStatus).toBe("sending");

    // Reconnect resync delivers both a missed peer message and the retried message
    state = messagesReducer(
      state,
      messagesResynced([
        {
          conversationId: convId,
          hasMore: false,
          messages: [
            {
              _id: "670000000000000000000002",
              conversationId: convId,
              sender: "user-bob",
              text: "Missed while offline",
              readBy: ["user-bob"],
              status: "sent",
              createdAt: "2026-11-22T10:00:30.000Z",
              updatedAt: "2026-11-22T10:00:30.000Z",
            },
            {
              _id: "670000000000000000000003",
              conversationId: convId,
              sender: senderId,
              clientMessageId: failedClientId,
              text: "Retry me",
              readBy: [senderId],
              status: "sent",
              createdAt: "2026-11-22T10:01:00.000Z",
              updatedAt: "2026-11-22T10:01:00.000Z",
            },
          ],
        },
      ])
    );

    expect(state.entities[failedClientId]).toBeUndefined();
    expect(state.ids).toHaveLength(3);
    expect(selectLastSeenMessageId({ messages: state }, convId)).toBe(
      "670000000000000000000003"
    );
  });

  it("tracks sending -> sent -> delivered -> read and group per-user read state", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });
    const clientMsgId = "cli-status-1";

    // 1. sending
    state = messagesReducer(
      state,
      messageOptimisticAdded({
        _id: clientMsgId,
        tempId: clientMsgId,
        clientMessageId: clientMsgId,
        conversationId: convId,
        sender: senderId,
        text: "Lifecycle test",
        deliveredTo: [senderId],
        readBy: [senderId],
        status: "sent",
        deliveryStatus: "sending",
        createdAt: "2026-11-22T10:00:00.000Z",
        updatedAt: "2026-11-22T10:00:00.000Z",
      })
    );
    expect(state.entities[clientMsgId]?.deliveryStatus).toBe("sending");

    // 2. sent
    state = messagesReducer(
      state,
      messageSendSucceeded({
        tempId: clientMsgId,
        message: {
          _id: "server-msg-1",
          conversationId: convId,
          sender: senderId,
          clientMessageId: clientMsgId,
          text: "Lifecycle test",
          deliveredTo: [senderId],
          readBy: [senderId],
          status: "sent",
          createdAt: "2026-11-22T10:00:00.000Z",
          updatedAt: "2026-11-22T10:00:00.000Z",
        },
      })
    );
    expect(state.entities["server-msg-1"]?.deliveryStatus).toBe("sent");
    expect(state.entities["server-msg-1"]?.status).toBe("sent");

    // 3. delivered
    state = messagesReducer(
      state,
      messagesDelivered({
        conversationId: convId,
        userId: "user-bob",
        messageIds: ["server-msg-1"],
      })
    );
    expect(state.entities["server-msg-1"]?.status).toBe("delivered");
    expect(state.entities["server-msg-1"]?.deliveredTo).toContain("user-bob");

    // 4a. group partial read (bob reads, charlie hasn't yet)
    state = messagesReducer(
      state,
      messagesMarkedRead({
        conversationId: convId,
        userId: "user-bob",
        lastReadMessageId: "server-msg-1",
        isGroup: true,
        allMembersRead: false,
      })
    );
    expect(state.entities["server-msg-1"]?.readBy).toContain("user-bob");
    expect(state.entities["server-msg-1"]?.status).toBe("delivered");

    // 4b. group all members read (charlie reads)
    state = messagesReducer(
      state,
      messagesMarkedRead({
        conversationId: convId,
        userId: "user-charlie",
        lastReadMessageId: "server-msg-1",
        isGroup: true,
        allMembersRead: true,
      })
    );
    expect(state.entities["server-msg-1"]?.readBy).toEqual([
      senderId,
      "user-bob",
      "user-charlie",
    ]);
    expect(state.entities["server-msg-1"]?.status).toBe("read");
  });

  it("handles messageEdited, messageReacted, and messageDeleted (me & everyone)", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    state = messagesReducer(
      state,
      messageReceived({
        _id: "msg-action-1",
        conversationId: convId,
        sender: senderId,
        text: "Original",
        readBy: [senderId],
        status: "sent",
        createdAt: "2026-11-22T10:00:00.000Z",
        updatedAt: "2026-11-22T10:00:00.000Z",
      })
    );
    state = messagesReducer(
      state,
      messageReceived({
        _id: "msg-action-2",
        conversationId: convId,
        sender: senderId,
        text: "Second",
        readBy: [senderId],
        status: "sent",
        createdAt: "2026-11-22T10:01:00.000Z",
        updatedAt: "2026-11-22T10:01:00.000Z",
      })
    );

    // Edit
    state = messagesReducer(
      state,
      messageEdited({
        conversationId: convId,
        messageId: "msg-action-1",
        text: "Edited!",
        editedAt: "2026-11-22T10:02:00.000Z",
        updatedAt: "2026-11-22T10:02:00.000Z",
      })
    );
    expect(state.entities["msg-action-1"]?.text).toBe("Edited!");
    expect(state.entities["msg-action-1"]?.editedAt).toBe(
      "2026-11-22T10:02:00.000Z"
    );

    // React
    state = messagesReducer(
      state,
      messageReacted({
        conversationId: convId,
        messageId: "msg-action-1",
        reactions: [{ emoji: "❤️", userIds: ["user-bob"] }],
      })
    );
    expect(state.entities["msg-action-1"]?.reactions).toEqual([
      { emoji: "❤️", userIds: ["user-bob"] },
    ]);

    // Delete for everyone clears content and reactions
    state = messagesReducer(
      state,
      messageDeleted({
        conversationId: convId,
        messageId: "msg-action-1",
        scope: "everyone",
        deletedForEveryoneAt: "2026-11-22T10:03:00.000Z",
      })
    );
    expect(state.entities["msg-action-1"]?.text).toBeUndefined();
    expect(state.entities["msg-action-1"]?.reactions).toEqual([]);
    expect(state.entities["msg-action-1"]?.deletedForEveryoneAt).toBe(
      "2026-11-22T10:03:00.000Z"
    );

    // Delete for me removes entity from state
    state = messagesReducer(
      state,
      messageDeleted({
        conversationId: convId,
        messageId: "msg-action-2",
        scope: "me",
        deletedForEveryoneAt: null,
      })
    );
    expect(state.entities["msg-action-2"]).toBeUndefined();
  });

  it("tracks prependedCount only when older cursor pages are loaded for Virtuoso firstItemIndex", () => {
    let state = messagesReducer(undefined, { type: "@@INIT" });

    // Initial page (no cursor) -> prependedCount remains 0
    state = messagesReducer(state, {
      type: fetchMessagesThunk.fulfilled.type,
      meta: { arg: { conversationId: convId } },
      payload: {
        conversationId: convId,
        messages: [
          {
            _id: "msg-30",
            conversationId: convId,
            sender: senderId,
            text: "Latest",
            readBy: [senderId],
            status: "sent" as const,
            deliveryStatus: "sent" as const,
            createdAt: "2026-11-22T10:05:00.000Z",
            updatedAt: "2026-11-22T10:05:00.000Z",
          },
        ],
        nextCursor: "msg-30",
        hasMore: true,
      },
    });
    expect(selectConversationMeta({ messages: state } as unknown as RootState, convId).prependedCount).toBe(0);

    // Older page (with cursor) -> prependedCount increments by newly added items
    state = messagesReducer(state, {
      type: fetchMessagesThunk.fulfilled.type,
      meta: { arg: { conversationId: convId, cursor: "msg-30" } },
      payload: {
        conversationId: convId,
        messages: [
          {
            _id: "msg-28",
            conversationId: convId,
            sender: senderId,
            text: "Older 1",
            readBy: [senderId],
            status: "sent" as const,
            deliveryStatus: "sent" as const,
            createdAt: "2026-11-22T10:03:00.000Z",
            updatedAt: "2026-11-22T10:03:00.000Z",
          },
          {
            _id: "msg-29",
            conversationId: convId,
            sender: senderId,
            text: "Older 2",
            readBy: [senderId],
            status: "sent" as const,
            deliveryStatus: "sent" as const,
            createdAt: "2026-11-22T10:04:00.000Z",
            updatedAt: "2026-11-22T10:04:00.000Z",
          },
        ],
        nextCursor: "msg-28",
        hasMore: true,
      },
    });
    expect(selectConversationMeta({ messages: state } as unknown as RootState, convId).prependedCount).toBe(2);
  });
});
