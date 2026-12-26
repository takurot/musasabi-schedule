import { z } from 'zod';

export const currentPasswordInput = z.string().min(1).max(1024);
export const personalPassword = currentPasswordInput.pipe(
  z.string().refine((value) => [...value].length >= 10),
);
