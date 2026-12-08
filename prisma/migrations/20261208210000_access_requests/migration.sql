-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'ACCESS_REQUESTED';

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "tokenHash" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "verifiedAt" TIMESTAMPTZ(3),
    "approvedAt" TIMESTAMPTZ(3),
    "declinedAt" TIMESTAMPTZ(3),
    "decidedById" TEXT,
    "invitationId" TEXT,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "access_request_one_decision" CHECK (
        num_nonnulls("approvedAt", "declinedAt") <= 1
        AND ("approvedAt" IS NULL OR "verifiedAt" IS NOT NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "AccessRequest_tokenHash_key" ON "AccessRequest"("tokenHash");

-- CreateIndex
CREATE INDEX "AccessRequest_email_idx" ON "AccessRequest"("email");

-- CreateIndex
CREATE INDEX "AccessRequest_verifiedAt_approvedAt_declinedAt_idx" ON "AccessRequest"("verifiedAt", "approvedAt", "declinedAt");

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
