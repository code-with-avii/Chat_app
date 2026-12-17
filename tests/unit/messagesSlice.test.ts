import { describe, it, expect } from "vitest";
import messagesReducer, {
  messageOptimisticAdded,
  messageSendSucceeded,
  messageSendFailed,
  messageReceived,
  fetchMessagesThunk,
  selectMessagesForConversation,
  selectConversationMeta,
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
});
