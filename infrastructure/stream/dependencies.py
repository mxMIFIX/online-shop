from pathlib import Path
import os
import shutil
import subprocess

home = Path(os.environ["SPARK_HOME"])
ivy = Path("/tmp/cart-ivy")
settings = Path("/tmp/cart-ivy.xml")
settings.write_text("""<ivysettings>
<settings defaultResolver="central"/>
<resolvers><ibiblio name="central" m2compatible="true" root="https://repo.maven.apache.org/maven2/"/></resolvers>
</ivysettings>""")
probe = Path("/tmp/resolve.py")
probe.write_text("print('Kafka dependencies resolved')")
subprocess.run([
    str(home / "bin/spark-submit"), "--master", "local[1]",
    "--conf", f"spark.jars.ivy={ivy}", "--conf", f"spark.jars.ivySettings={settings}",
    "--packages", "org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.5", str(probe)
], check=True)
files = list((ivy / "jars").glob("*.jar"))
for name in ["spark-sql-kafka", "spark-token-provider-kafka", "kafka-clients", "commons-pool2"]:
    if not any(name in path.name for path in files):
        raise RuntimeError(name)
for path in files:
    name = path.name.split("_", 1)[-1]
    if any(name.startswith(prefix) for prefix in ("spark-sql-kafka", "spark-token-provider-kafka", "kafka-clients", "commons-pool2")):
        shutil.copyfile(path, home / "jars" / name)
shutil.rmtree(ivy)
