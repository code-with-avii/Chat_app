import { describe, it, expect } from "vitest";
import {
  sendMessagePayloadSchema,
  markReadPayloadSchema,
} from "@/server/sockets/handlers/message";
import { typingPayloadSchema } from "@/server/sockets/handlers/typing";
import {
  createConversationBodySchema,
  defaultDirectBodySchema,
} from "@/server/schemas/conversation.schemas";
import {
  deleteMessagePayloadSchema,
  editMessagePayloadSchema,
  markDeliveredPayloadSchema,
  reactMessagePayloadSchema,
  resyncMessagesPayloadSchema,
} from "@/server/schemas/message.schemas";
import {
  acceptInviteBodySchema,
  createInviteBodySchema,
  normalizePhoneToE164,
  phoneVerificationRequestSchema,
  phoneVerificationVerifySchema,
} from "@/server/schemas/invite.schemas";

describe("Socket & API Zod Schemas Validation", () => {
  describe("sendMessagePayloadSchema", () => {
    it("accepts valid text payload", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        text: "Hello world!",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.text).toBe("Hello world!");
      }
    });

    it("accepts valid image payload", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        imageUrl: "https://res.cloudinary.com/demo/image/upload/sample.jpg",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it("accepts both text and image payload", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        text: "Check this photo",
        imageUrl: "https://res.cloudinary.com/demo/image/upload/sample.jpg",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(true);
    });

    it("rejects payload missing both text and imageUrl", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("rejects empty/whitespace text when imageUrl is absent", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        text: "    ",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("rejects invalid imageUrl format", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        imageUrl: "not-a-valid-url",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("rejects missing tempId", () => {
      const payload = {
        conversationId: "conv-456",
        text: "Hello",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("rejects missing conversationId", () => {
      const payload = {
        tempId: "temp-123",
        text: "Hello",
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });

    it("rejects text exceeding 5000 characters", () => {
      const payload = {
        tempId: "temp-123",
        conversationId: "conv-456",
        text: "a".repeat(5001),
      };
      const result = sendMessagePayloadSchema.safeParse(payload);
      expect(result.success).toBe(false);
    });
  });

  describe("markReadPayloadSchema", () => {
    it("accepts valid conversationId", () => {
      const result = markReadPayloadSchema.safeParse({
        conversationId: "conv-123",
      });
      expect(result.success).toBe(true);
    });

    it("rejects empty conversationId", () => {
      const result = markReadPayloadSchema.safeParse({
        conversationId: "",
      });
      expect(result.success).toBe(false);
    });

    it("rejects missing conversationId", () => {
      const result = markReadPayloadSchema.safeParse({});
      expect(result.success).toBe(false);
    });
  });

  describe("typingPayloadSchema", () => {
    it("accepts valid conversationId", () => {
      const result = typingPayloadSchema.safeParse({
        conversationId: "conv-abc",
      });
      expect(result.success).toBe(true);
    });

    it("rejects empty conversationId", () => {
      const result = typingPayloadSchema.safeParse({
        conversationId: "",
      });
      expect(result.success).toBe(false);
    });
  });

  describe("createConversationBodySchema", () => {
    it("validates direct conversation creation", () => {
      const result = createConversationBodySchema.safeParse({
        isGroup: false,
        otherId: "user-target-id",
      });
      expect(result.success).toBe(true);
    });

    it("rejects direct conversation without otherId", () => {
      const result = createConversationBodySchema.safeParse({
        isGroup: false,
      });
      expect(result.success).toBe(false);
    });

    it("validates group conversation creation with name and members", () => {
      const result = createConversationBodySchema.safeParse({
        isGroup: true,
        name: "Dev Team",
        memberIds: ["user-1", "user-2"],
      });
      expect(result.success).toBe(true);
    });

    it("rejects group conversation without members", () => {
      const result = createConversationBodySchema.safeParse({
        isGroup: true,
        name: "Dev Team",
        memberIds: [],
      });
      expect(result.success).toBe(false);
    });

    it("rejects group conversation without name", () => {
      const result = createConversationBodySchema.safeParse({
        isGroup: true,
        name: "   ",
        memberIds: ["user-1"],
      });
      expect(result.success).toBe(false);
    });
  });

  describe("defaultDirectBodySchema", () => {
    it("validates direct payload without isGroup flag", () => {
      const result = defaultDirectBodySchema.safeParse({
        otherId: "user-999",
      });
      expect(result.success).toBe(true);
    });
  });

  describe("clientMessageId & resyncMessagesPayloadSchema", () => {
    it("accepts clientMessageId without tempId on sendMessagePayloadSchema", () => {
      const result = sendMessagePayloadSchema.safeParse({
        clientMessageId: "cli-uuid-123",
        conversationId: "conv-456",
        text: "Hello with clientMessageId",
      });
      expect(result.success).toBe(true);
    });

    it("rejects empty or oversized clientMessageId", () => {
      expect(
        sendMessagePayloadSchema.safeParse({
          clientMessageId: "   ",
          conversationId: "conv-456",
          text: "Hello",
        }).success
      ).toBe(false);

      expect(
        sendMessagePayloadSchema.safeParse({
          clientMessageId: "x".repeat(129),
          conversationId: "conv-456",
          text: "Hello",
        }).success
      ).toBe(false);
    });

    it("validates resyncMessagesPayloadSchema and rejects empty or oversized lists", () => {
      expect(
        resyncMessagesPayloadSchema.safeParse({
          conversations: [{ conversationId: "conv-1", lastMessageId: "msg-1" }],
        }).success
      ).toBe(true);

      expect(
        resyncMessagesPayloadSchema.safeParse({
          conversations: [],
        }).success
      ).toBe(false);

      expect(
        resyncMessagesPayloadSchema.safeParse({
          conversations: [{ conversationId: "   " }],
        }).success
      ).toBe(false);
    });

    it("validates markDeliveredPayloadSchema and markReadPayloadSchema", () => {
      expect(
        markDeliveredPayloadSchema.safeParse({
          conversationId: "conv-1",
          messageIds: ["msg-1", "msg-2"],
        }).success
      ).toBe(true);

      expect(
        markDeliveredPayloadSchema.safeParse({
          conversationId: "conv-1",
          messageIds: [],
        }).success
      ).toBe(false);

      expect(
        markReadPayloadSchema.safeParse({
          conversationId: "conv-1",
          lastReadMessageId: "msg-99",
        }).success
      ).toBe(true);

      expect(
        markReadPayloadSchema.safeParse({
          conversationId: "conv-1",
          lastReadMessageId: "   ",
        }).success
      ).toBe(false);
    });

    it("validates editMessagePayloadSchema, deleteMessagePayloadSchema, and reactMessagePayloadSchema", () => {
      expect(
        editMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          text: "Edited content",
        }).success
      ).toBe(true);
      expect(
        editMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          text: "   ",
        }).success
      ).toBe(false);

      expect(
        deleteMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          scope: "me",
        }).success
      ).toBe(true);
      expect(
        deleteMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          scope: "everyone",
        }).success
      ).toBe(true);
      expect(
        deleteMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          scope: "all",
        }).success
      ).toBe(false);

      expect(
        reactMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          emoji: "🔥",
        }).success
      ).toBe(true);
      expect(
        reactMessagePayloadSchema.safeParse({
          conversationId: "conv-1",
          messageId: "msg-1",
          emoji: "bad emoji",
        }).success
      ).toBe(false);
    });

    it("validates invite and phone verification schemas", () => {
      expect(
        createInviteBodySchema.safeParse({
          channel: "email",
          value: "friend@example.com",
        }).success
      ).toBe(true);

      expect(
        createInviteBodySchema.safeParse({
          channel: "email",
          value: "bad-email",
        }).success
      ).toBe(false);

      expect(
        createInviteBodySchema.safeParse({
          channel: "phone",
          value: "(415) 555-2671",
          defaultCountry: "US",
        }).success
      ).toBe(true);

      expect(
        createInviteBodySchema.safeParse({
          channel: "phone",
          value: "123",
        }).success
      ).toBe(false);

      expect(normalizePhoneToE164("(415) 555-2671", "US")).toBe("+14155552671");

      expect(
        acceptInviteBodySchema.safeParse({ token: "a".repeat(64) }).success
      ).toBe(true);
      expect(
        acceptInviteBodySchema.safeParse({ token: "short" }).success
      ).toBe(false);

      expect(
        phoneVerificationRequestSchema.safeParse({ phone: "+14155552671" }).success
      ).toBe(true);
      expect(
        phoneVerificationVerifySchema.safeParse({
          phone: "+14155552671",
          code: "123456",
        }).success
      ).toBe(true);
      expect(
        phoneVerificationVerifySchema.safeParse({
          phone: "+14155552671",
          code: "12ab56",
        }).success
      ).toBe(false);
    });
  });
});
