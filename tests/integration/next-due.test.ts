import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createPrismaClient } from "../../lib/db-client";
import { getNextDueInMs } from "../../worker/src/queue";
import {
  Difficulty,
  SubmissionJobStatus,
  SubmissionStatus,
} from "../../lib/generated/prisma";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const applicationDatabaseUrl = process.env.DATABASE_URL;
const describeIntegration = describe.skipIf(!testDatabaseUrl);

describeIntegration("getNextDueInMs integration", () => {
  let prismaResources: ReturnType<typeof createPrismaClient> | undefined;
  const created = {
    jobIds: [] as string[],
    submissionIds: [] as string[],
    problemIds: [] as string[],
    userIds: [] as string[],
  };

  const getPrisma = () => {
    if (!prismaResources) {
      throw new Error("Integration database client is not initialized.");
    }
    return prismaResources.prisma;
  };

  beforeAll(async () => {
    if (!testDatabaseUrl) {
      throw new Error("TEST_DATABASE_URL is required for integration tests.");
    }
    if (testDatabaseUrl === applicationDatabaseUrl) {
      throw new Error("TEST_DATABASE_URL must not equal DATABASE_URL.");
    }

    prismaResources = createPrismaClient(testDatabaseUrl);
    await prismaResources.prisma.$connect();
  });

  afterEach(async () => {
    const prisma = getPrisma();
    await prisma.submissionJob.deleteMany({
      where: { id: { in: created.jobIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: created.submissionIds } },
    });
    await prisma.problem.deleteMany({
      where: { id: { in: created.problemIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: created.userIds } },
    });
    created.jobIds = [];
    created.submissionIds = [];
    created.problemIds = [];
    created.userIds = [];
  });

  afterAll(async () => {
    if (prismaResources) {
      await prismaResources.disconnect();
    }
  });

  async function createJob({
    status,
    availableAt,
    leaseExpiresAt,
  }: {
    status: SubmissionJobStatus;
    availableAt?: Date;
    leaseExpiresAt?: Date;
  }) {
    const suffix = randomUUID();
    const userId = `test-user-${suffix}`;
    const problemId = `test-problem-${suffix}`;
    const submissionId = `test-submission-${suffix}`;
    const jobId = `test-job-${suffix}`;
    created.userIds.push(userId);
    created.problemIds.push(problemId);
    created.submissionIds.push(submissionId);
    created.jobIds.push(jobId);

    const prisma = getPrisma();
    await prisma.user.create({
      data: {
        id: userId,
        clerkId: `test-clerk-${suffix}`,
        email: `test-${suffix}@example.invalid`,
      },
    });
    await prisma.problem.create({
      data: {
        id: problemId,
        userId,
        title: `Test problem ${suffix}`,
        description: "Test problem description",
        difficulty: Difficulty.EASY,
        tags: ["test"],
        example: {},
        constraints: "None",
        testCases: [],
        codeSnippets: {},
        referenceSolutions: {},
      },
    });
    await prisma.submission.create({
      data: {
        id: submissionId,
        userId,
        problemId,
        language: "JavaScript",
        sourceCode: "console.log('test')",
        status: SubmissionStatus.PENDING,
      },
    });
    await prisma.submissionJob.create({
      data: {
        id: jobId,
        submissionId,
        status,
        availableAt,
        leaseExpiresAt,
        testCases: [],
      },
    });
  }

  it("returns null for an empty job table", async () => {
    await expect(getNextDueInMs(getPrisma())).resolves.toBeNull();
  });

  it("returns zero for a past pending job", async () => {
    await createJob({
      status: SubmissionJobStatus.PENDING,
      availableAt: new Date(Date.now() - 1_000),
    });

    await expect(getNextDueInMs(getPrisma())).resolves.toBe(0);
  });

  it("returns the retry wait time", async () => {
    await createJob({
      status: SubmissionJobStatus.RETRY_WAIT,
      availableAt: new Date(Date.now() + 5_000),
    });

    const nextDueInMs = await getNextDueInMs(getPrisma());
    expect(nextDueInMs).toBeGreaterThanOrEqual(3_000);
    expect(nextDueInMs).toBeLessThanOrEqual(5_500);
  });

  it("returns the running lease expiry time", async () => {
    await createJob({
      status: SubmissionJobStatus.RUNNING,
      leaseExpiresAt: new Date(Date.now() + 180_000),
    });

    const nextDueInMs = await getNextDueInMs(getPrisma());
    expect(nextDueInMs).toBeGreaterThanOrEqual(170_000);
    expect(nextDueInMs).toBeLessThanOrEqual(181_000);
  });

  it("ignores terminal job statuses", async () => {
    await createJob({
      status: SubmissionJobStatus.SUCCEEDED,
      availableAt: new Date(Date.now() - 1_000),
    });
    await createJob({
      status: SubmissionJobStatus.DEAD,
      availableAt: new Date(Date.now() - 1_000),
    });

    await expect(getNextDueInMs(getPrisma())).resolves.toBeNull();
  });
});
