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
});
