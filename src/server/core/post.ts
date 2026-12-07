import { reddit } from '@devvit/web/server';

export const createPost = async () => {
  return await reddit.submitCustomPost({
    title: 'Ferry Tilt: load the daily cargo without capsizing',
  });
};
