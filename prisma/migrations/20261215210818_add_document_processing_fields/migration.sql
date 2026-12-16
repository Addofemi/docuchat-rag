/*
  Warnings:

  - You are about to drop the column `chunkIndex` on the `Chunk` table. All the data in the column will be lost.
  - Added the required column `index` to the `Chunk` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Chunk" DROP COLUMN "chunkIndex",
ADD COLUMN     "index" INTEGER NOT NULL,
ADD COLUMN     "tokenCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "content" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "error" TEXT;
