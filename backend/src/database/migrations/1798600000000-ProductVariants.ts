import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductVariants1798600000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            ALTER TABLE products
                ADD COLUMN parent_id uuid REFERENCES products(id) ON DELETE RESTRICT,
                ADD COLUMN variant_size varchar(32),
                ADD COLUMN variant_color varchar(32),
                ADD COLUMN variants_enabled boolean NOT NULL DEFAULT false,
                ADD CONSTRAINT variant_shape CHECK (
                    (parent_id IS NULL AND variant_size IS NULL AND variant_color IS NULL)
                    OR (parent_id IS NOT NULL AND id <> parent_id AND NOT on_sale AND NOT variants_enabled
                        AND variant_size IS NOT NULL AND variant_color IS NOT NULL
                        AND length(trim(variant_size)) > 0 AND length(trim(variant_color)) > 0)
                );
            CREATE UNIQUE INDEX variant_attributes ON products(parent_id, variant_size, variant_color)
                WHERE parent_id IS NOT NULL;
            CREATE FUNCTION guard_product_family() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF TG_OP = 'UPDATE' AND OLD.parent_id IS DISTINCT FROM NEW.parent_id THEN
                    RAISE EXCEPTION 'A product cannot change its family';
                END IF;
                IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM products WHERE id = NEW.parent_id AND parent_id IS NULL
                ) THEN
                    RAISE EXCEPTION 'Variant requires a base product';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER product_family_guard BEFORE INSERT OR UPDATE OF parent_id ON products
                FOR EACH ROW EXECUTE FUNCTION guard_product_family();
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query(`
            LOCK TABLE products IN ACCESS EXCLUSIVE MODE;
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM products WHERE parent_id IS NOT NULL OR variants_enabled) THEN
                    RAISE EXCEPTION 'Keep the expanded schema and disable variants instead';
                END IF;
            END;
            $$;
            DROP TRIGGER product_family_guard ON products;
            DROP FUNCTION guard_product_family();
            ALTER TABLE products DROP COLUMN parent_id, DROP COLUMN variant_size,
                DROP COLUMN variant_color, DROP COLUMN variants_enabled;
        `);
    }
}
