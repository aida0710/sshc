package sftp

import (
	"bytes"
	"encoding/binary"
	"io"
	"testing"
)

func TestAttributeReaderPreservesFragmentedFramesAndLeavesFileDataUnchanged(t *testing.T) {
	responses := newResponseShapeCheck()
	responses.observeRequest(requestFrame(sftpReadPacket, 1, sftpString("h"), make([]byte, 8), binary.BigEndian.AppendUint32(nil, 2)))
	packet := responsePacket(sftpDataPacket, 1, sftpString("xy"))
	frame := new(bytes.Buffer)
	_ = binary.Write(frame, binary.BigEndian, uint32(len(packet)))
	frame.Write(packet)
	original := append([]byte(nil), frame.Bytes()...)
	reader := &attributeReader{source: frame, responses: responses}
	var actual bytes.Buffer
	buffer := make([]byte, 1)
	for {
		count, err := reader.Read(buffer)
		actual.Write(buffer[:count])
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if !bytes.Equal(actual.Bytes(), original) {
		t.Fatalf("data packet changed: %x", actual.Bytes())
	}
	for _, packet := range [][]byte{{sftpAttributesPacket}, {sftpNamesPacket, 0, 0, 0, 1, 255, 255, 255, 255}} {
		if _, err := preserveMetadataFlags(packet); err == nil {
			t.Fatalf("malformed packet accepted: %x", packet)
		}
	}
}
