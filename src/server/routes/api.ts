import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ErrorResponse, InitResponse } from '../../shared/api';
import { initResponse } from '../core/init';

export const api = new Hono();

api.get('/init', async (c) => {
  const { postId } = context;
  if (!postId) {
    console.error('API init: postId missing from devvit context');
    return c.json<ErrorResponse>({ status: 'error', message: 'postId is required but missing from context' }, 400);
  }
  try {
    const username = await reddit.getCurrentUsername();
    return c.json<InitResponse>(initResponse(postId, username, new Date()));
  } catch (error) {
    console.error(`API init error for post ${postId}:`, error);
    return c.json<ErrorResponse>({ status: 'error', message: 'Initialization failed' }, 500);
  }
});
