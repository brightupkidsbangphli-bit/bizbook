"""APK Signature Scheme v2 signer (RSA-2048 / SHA-256, algo 0x0103)."""
import struct,hashlib,sys
from cryptography.hazmat.primitives import serialization,hashes
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography import x509
def lp(b):return struct.pack('<I',len(b))+b
def seq(items):return lp(b''.join(lp(i) for i in items))
def chunked(sections):
    ds=[]
    for s in sections:
        for i in range(0,len(s),1048576):
            c=s[i:i+1048576];ds.append(hashlib.sha256(b'\xa5'+struct.pack('<I',len(c))+c).digest())
    return hashlib.sha256(b'\x5a'+struct.pack('<I',len(ds))+b''.join(ds)).digest()
def sign(inp,out,keyf,certf):
    d=open(inp,'rb').read()
    e=d.rfind(b'PK\x05\x06');assert e>0
    cd_size,cd_off=struct.unpack('<II',d[e+12:e+20])
    assert d[cd_off-16:cd_off]!=b'APK Sig Block 42','already signed'
    sec1,cd,eocd=d[:cd_off],d[cd_off:cd_off+cd_size],d[e:]
    dg=chunked([sec1,cd,eocd])
    key=serialization.load_pem_private_key(open(keyf,'rb').read(),None)
    cert=x509.load_pem_x509_certificate(open(certf,'rb').read())
    certder=cert.public_bytes(serialization.Encoding.DER)
    pub=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    digests=seq([struct.pack('<I',0x0103)+lp(dg)])
    signed_data=digests+seq([certder])+lp(b'')
    sig=key.sign(signed_data,padding.PKCS1v15(),hashes.SHA256())
    signer=lp(signed_data)+seq([struct.pack('<I',0x0103)+lp(sig)])+lp(pub)
    value=seq([signer])
    pair=struct.pack('<Q',4+len(value))+struct.pack('<I',0x7109871a)+value
    size=len(pair)+8+16
    block=struct.pack('<Q',size)+pair+struct.pack('<Q',size)+b'APK Sig Block 42'
    neweocd=eocd[:16]+struct.pack('<I',cd_off+len(block))+eocd[20:]
    open(out,'wb').write(sec1+block+cd+neweocd)
if __name__=='__main__':sign(*sys.argv[1:5])
