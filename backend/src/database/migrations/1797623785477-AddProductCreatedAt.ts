import { MigrationInterface, QueryRunner } from "typeorm";

export class AddProductCreatedAt1797623785477 implements MigrationInterface {
    name = 'AddProductCreatedAt1797623785477'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" ADD "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "created_at"`);
    }

}
