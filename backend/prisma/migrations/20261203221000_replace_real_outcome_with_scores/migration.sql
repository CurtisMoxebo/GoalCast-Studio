-- AlterTable
ALTER TABLE `game_predictions`
  DROP COLUMN `realOutcome`,
  ADD COLUMN `homeScore` INT NULL,
  ADD COLUMN `awayScore` INT NULL;
