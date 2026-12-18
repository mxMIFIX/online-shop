import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1797608363096 implements MigrationInterface {
    name = 'InitialSchema1797608363096'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."users_role_enum" AS ENUM('customer', 'manager')`);
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "email" character varying(120) NOT NULL, "role" "public"."users_role_enum" NOT NULL DEFAULT 'customer', CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "products" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(200) NOT NULL, "price_minor" integer NOT NULL, "currency" character(3) NOT NULL DEFAULT 'UAH', "on_sale" boolean NOT NULL DEFAULT true, CONSTRAINT "CHK_458623273d82e13048eb9fad95" CHECK ("price_minor" >= 0), CONSTRAINT "PK_0806c755e0aca124e67c0cf6d7d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "stock" ("product_id" uuid NOT NULL, "qty" integer NOT NULL DEFAULT '0', CONSTRAINT "CHK_9f1f45758e809442aa8ee4154a" CHECK ("qty" >= 0), CONSTRAINT "PK_375ba760c8cff338fc8c94b416c" PRIMARY KEY ("product_id"))`);
        await queryRunner.query(`CREATE TABLE "order_lines" ("order_id" uuid NOT NULL, "product_id" uuid NOT NULL, "qty" integer NOT NULL, "unit_price_minor" integer NOT NULL, CONSTRAINT "CHK_9335464ee7d72f2b792ea30433" CHECK ("unit_price_minor" >= 0), CONSTRAINT "CHK_02e80b9733d72b40d8fa90f5fb" CHECK ("qty" > 0), CONSTRAINT "PK_8e08b80d6228294325a3895f2b0" PRIMARY KEY ("order_id", "product_id"))`);
        await queryRunner.query(`CREATE TYPE "public"."shop_orders_status_enum" AS ENUM('held', 'paid', 'shipped', 'expired', 'cancelled')`);
        await queryRunner.query(`CREATE TABLE "shop_orders" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "total_minor" bigint NOT NULL, "currency" character(3) NOT NULL DEFAULT 'UAH', "status" "public"."shop_orders_status_enum" NOT NULL DEFAULT 'held', "version" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "CHK_2f78a2c65fa35092bb55c6b690" CHECK ("expires_at" > "created_at"), CONSTRAINT "CHK_432910ae68f8a9a5cdcd2431b1" CHECK ("total_minor" >= 0), CONSTRAINT "PK_144b24698d178764ea5bb26da3b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "stock" ADD CONSTRAINT "FK_375ba760c8cff338fc8c94b416c" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_6a619803439ea92778cafc8fb54" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_c33a737fbeb5050911ca729aaed" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "shop_orders" ADD CONSTRAINT "FK_d2eacfaaaa91a45ac6660fb6bea" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "shop_orders" DROP CONSTRAINT "FK_d2eacfaaaa91a45ac6660fb6bea"`);
        await queryRunner.query(`ALTER TABLE "order_lines" DROP CONSTRAINT "FK_c33a737fbeb5050911ca729aaed"`);
        await queryRunner.query(`ALTER TABLE "order_lines" DROP CONSTRAINT "FK_6a619803439ea92778cafc8fb54"`);
        await queryRunner.query(`ALTER TABLE "stock" DROP CONSTRAINT "FK_375ba760c8cff338fc8c94b416c"`);
        await queryRunner.query(`DROP TABLE "shop_orders"`);
        await queryRunner.query(`DROP TYPE "public"."shop_orders_status_enum"`);
        await queryRunner.query(`DROP TABLE "order_lines"`);
        await queryRunner.query(`DROP TABLE "stock"`);
        await queryRunner.query(`DROP TABLE "products"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
    }

}
