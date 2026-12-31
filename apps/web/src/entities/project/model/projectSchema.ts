import { z } from 'zod';

import { VIDEO_TYPES } from '@/entities/video-type/@x/project';

export const MAX_PROJECT_NAME_LENGTH = 40;
export const MAX_GUIDELINES_LENGTH = 4000;

export const projectGuideFileSchema = z.object({
  name: z.string(),
  type: z.enum(VIDEO_TYPES),
  guidelines: z.string(),
  maxDuration: z.number().optional(),
  references: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      duration: z.number(),
      cuts: z.number(),
      avgCutSec: z.number(),
      structure: z.string(),
      pacing: z.string(),
      captions: z.string(),
      tone: z.string(),
      frames: z.array(z.string()),
    }),
  ),
});
