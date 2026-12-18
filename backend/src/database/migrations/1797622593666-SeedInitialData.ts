import {MigrationInterface, QueryRunner} from "typeorm";

export class SeedInitialData1797622593666 implements MigrationInterface {

    public async up(queryRunner: QueryRunner): Promise<void> {

        await queryRunner.query(`
            INSERT INTO "users" ("id", "email", "role")
            VALUES ('00000000-0000-4000-8000-000000000001', 'buyer1@example.com', 'customer'),
                   ('00000000-0000-4000-8000-000000000002', 'buyer2@example.com', 'customer'),
                   ('00000000-0000-4000-8000-000000000003', 'manager@example.com', 'manager')
        `);

        await queryRunner.query(`
            INSERT INTO "products" ("id", "title", "price_minor")
            VALUES ('00000000-0000-4000-8000-000000000101', 'Mechanical Keyboard', 250000),
                   ('00000000-0000-4000-8000-000000000102', 'Wireless Mouse', 120000),
                   ('00000000-0000-4000-8000-000000000103', 'Gaming Headphones', 320000),
                   ('00000000-0000-4000-8000-000000000104', 'USB Microphone', 450000),
                   ('00000000-0000-4000-8000-000000000105', 'Mouse Pad', 45000),
                   ('00000000-0000-4000-8000-000000000106', 'Webcam', 180000)
        `);

        await queryRunner.query(`
            INSERT INTO "stock" ("product_id", "qty")
            VALUES ('00000000-0000-4000-8000-000000000101', 100),
                   ('00000000-0000-4000-8000-000000000102', 50),
                   ('00000000-0000-4000-8000-000000000103', 30),
                   ('00000000-0000-4000-8000-000000000104', 15),
                   ('00000000-0000-4000-8000-000000000105', 200),
                   ('00000000-0000-4000-8000-000000000106', 0)
        `);

    }

    public async down(queryRunner: QueryRunner): Promise<void> {

        const productIds = [
            '00000000-0000-4000-8000-000000000101',
            '00000000-0000-4000-8000-000000000102',
            '00000000-0000-4000-8000-000000000103',
            '00000000-0000-4000-8000-000000000104',
            '00000000-0000-4000-8000-000000000105',
            '00000000-0000-4000-8000-000000000106',
        ];

        const userIds = [
            '00000000-0000-4000-8000-000000000001',
            '00000000-0000-4000-8000-000000000002',
            '00000000-0000-4000-8000-000000000003',
        ];

        await queryRunner.query(
            `DELETE
             FROM "stock"
             WHERE "product_id" = ANY ($1:: uuid [])`,
            [productIds],
        );

        await queryRunner.query(
            `DELETE
             FROM "products"
             WHERE "id" = ANY ($1:: uuid [])`,
            [productIds],
        );

        await queryRunner.query(
            `DELETE
             FROM "users"
             WHERE "id" = ANY ($1:: uuid [])`,
            [userIds],
        );

    }

}
