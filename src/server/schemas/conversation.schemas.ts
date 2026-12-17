import { z } from "zod";

export const createConversationBodySchema = z.discriminatedUnion("isGroup", [
  z.object({
    isGroup: z.literal(false),
    otherId: z.string().min(1).optional(),
    otherUserId: z.string().min(1).optional(),
  }).refine((data) => data.otherId || data.otherUserId, {
    message: "otherId or otherUserId is required",
  }),
  z.object({
    isGroup: z.literal(true),
    name: z.string().trim().min(1, "Group name is required").max(100),
    memberIds: z
      .array(z.string().min(1))
      .min(1, "At least one additional member is required"),
  }),
]);

export const defaultDirectBodySchema = z
  .object({
    otherId: z.string().min(1).optional(),
    otherUserId: z.string().min(1).optional(),
    isGroup: z.literal(false).optional(),
  })
  .refine((data) => data.otherId || data.otherUserId, {
    message: "otherId or otherUserId is required",
  });

