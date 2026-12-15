package edu.attendance.attendance_student

import android.provider.Settings
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.embedding.android.FlutterActivity
import io.flutter.plugin.common.MethodChannel
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "attendance_crypto")
            .setMethodCallHandler { call, result ->
                try {
                    when (call.method) {
                        "installationId" -> {
                            val androidId = Settings.Secure.getString(
                                contentResolver,
                                Settings.Secure.ANDROID_ID,
                            )
                            if (androidId.isNullOrBlank()) {
                                result.error("INSTALLATION_ID_UNAVAILABLE", "Android did not provide an installation ID", null)
                            } else {
                                result.success("${applicationContext.packageName}:$androidId")
                            }
                        }
                        "generateKeyPair" -> {
                            val generator = KeyPairGenerator.getInstance("EC")
                            generator.initialize(ECGenParameterSpec("secp256r1"))
                            val pair = generator.generateKeyPair()
                            val privateKey = pair.private as ECPrivateKey
                            val publicKey = pair.public as ECPublicKey
                            result.success(
                                mapOf(
                                    "d" to fixed32(privateKey.s),
                                    "x" to fixed32(publicKey.w.affineX),
                                    "y" to fixed32(publicKey.w.affineY),
                                ),
                            )
                        }

                        "sign" -> {
                            val privateKey = KeyFactory.getInstance("EC").generatePrivate(
                                ECPrivateKeySpec(
                                    BigInteger(1, requireNotNull(call.argument<ByteArray>("d"))),
                                    ecParameters(),
                                ),
                            )
                            val signer = Signature.getInstance("SHA256withECDSA")
                            signer.initSign(privateKey)
                            signer.update(requireNotNull(call.argument<ByteArray>("message")))
                            result.success(signer.sign())
                        }

                        "verify" -> {
                            val publicKey = KeyFactory.getInstance("EC").generatePublic(
                                ECPublicKeySpec(
                                    java.security.spec.ECPoint(
                                        BigInteger(1, requireNotNull(call.argument<ByteArray>("x"))),
                                        BigInteger(1, requireNotNull(call.argument<ByteArray>("y"))),
                                    ),
                                    ecParameters(),
                                ),
                            )
                            val verifier = Signature.getInstance("SHA256withECDSA")
                            verifier.initVerify(publicKey)
                            verifier.update(requireNotNull(call.argument<ByteArray>("message")))
                            result.success(verifier.verify(requireNotNull(call.argument<ByteArray>("signature"))))
                        }

                        else -> result.notImplemented()
                    }
                } catch (error: Exception) {
                    result.error("ECDSA_FAILED", error.message, null)
                }
            }
    }

    private fun ecParameters(): ECParameterSpec {
        val parameters = AlgorithmParameters.getInstance("EC")
        parameters.init(ECGenParameterSpec("secp256r1"))
        return parameters.getParameterSpec(ECParameterSpec::class.java)
    }

    private fun fixed32(value: BigInteger): ByteArray {
        val encoded = value.toByteArray().let {
            if (it.size == 33 && it[0] == 0.toByte()) it.copyOfRange(1, it.size) else it
        }
        require(encoded.size <= 32) { "Invalid P-256 integer" }
        return ByteArray(32).also { encoded.copyInto(it, 32 - encoded.size) }
    }
}
