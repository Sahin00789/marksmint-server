import { z } from 'zod';
import { uuidSchema } from '../../shared/validation.js';

export const hallGenderPolicySchema = z.enum(['BOYS', 'GIRLS', 'BOTH']);

export const examHallRoomSchema = z.object({
  id: z.string().uuid(),
  examinationId: z.string().uuid(),
  name: z.string(),
  columnBenches: z.array(z.number().int()),
  allowedClassIds: z.array(z.string()),
  genderPolicy: hallGenderPolicySchema,
  seatsPerBench: z.number().int(),
  avoidSameClassAdjacent: z.boolean(),
  createdAt: z.string(),
});

export type ExamHallRoom = z.infer<typeof examHallRoomSchema>;

export const examHallRoomListResponseSchema = z.object({ data: z.array(examHallRoomSchema) });
export const examHallRoomResponseSchema = z.object({ data: examHallRoomSchema });

export const hallPlanListQuerySchema = z.object({ examinationId: uuidSchema });

const roomFields = {
  name: z.string().trim().min(1).max(60),
  columnBenches: z
    .array(z.number().int().min(1).max(30))
    .min(1)
    .max(20),
  allowedClassIds: z.array(uuidSchema).max(60),
  genderPolicy: hallGenderPolicySchema,
  seatsPerBench: z.number().int().min(1).max(6),
  avoidSameClassAdjacent: z.boolean(),
};

export const createExamHallRoomBodySchema = z
  .object({ examinationId: uuidSchema, ...roomFields })
  .strict();

export const updateExamHallRoomBodySchema = z.object(roomFields).strict();

export const examHallRoomIdParamsSchema = z.object({ id: uuidSchema });

export const deleteExamHallRoomResponseSchema = z.object({
  data: z.object({ id: z.string().uuid() }),
});

export type CreateExamHallRoomInput = z.infer<typeof createExamHallRoomBodySchema>;
export type UpdateExamHallRoomInput = z.infer<typeof updateExamHallRoomBodySchema>;
