import { NextResponse } from 'next/server';
import { requireAuth, withErrorHandler } from '@/lib/api-error';
import { getQuizDashboardCourses } from '@/lib/quiz/dashboard';

export const GET = withErrorHandler(async () => {
    const user = await requireAuth();
    const courses = await getQuizDashboardCourses(user.user_id);
    return NextResponse.json({ courses });
});
